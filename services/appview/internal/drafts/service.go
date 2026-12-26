package drafts

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/config"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

var (
	uuid           = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	errInvalid     = errors.New("invalid draft")
	errConflict    = errors.New("draft revision conflict")
	errQuota       = errors.New("draft quota exceeded")
	errPending     = errors.New("draft upload pending")
	errUnavailable = errors.New("draft storage unavailable")
)

type storageConfig struct {
	Endpoint, Bucket, AccessKeyID, SecretAccessKey, Region string
}

type Service struct {
	objects objectStore

	db     *sqlitedb.DB
	cipher cipher.AEAD
}

// Only standalone SQLite instances with no draft storage configured can
// start without a vault. Hosted services must validate both credentials and key.
func FromEnvironment(db *sqlitedb.DB, env config.Env) (*Service, error) {
	if env.StringOr("RUNTIME_MODE", "server") == "server" && env.StringOr("DATABASE_BACKEND", "sqlite") == "sqlite" &&
		env["SOCIAL_DRAFT_STORAGE_KEY"] == "" && env["SOCIAL_DRAFT_STORAGE_BACKEND"] == "" && env["SOCIAL_DRAFT_S3_ENDPOINT"] == "" {
		return nil, nil
	}
	objects, err := objectStoreFromEnvironment(env)
	if err != nil {
		return nil, err
	}
	encoded := env["SOCIAL_DRAFT_STORAGE_KEY"]
	key, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(key) != 32 || base64.StdEncoding.EncodeToString(key) != encoded {
		return nil, errUnavailable
	}
	service, err := newService(db, key)
	if err != nil {
		return nil, err
	}
	service.objects = objects
	return service, nil
}

func objectStoreFromEnvironment(env config.Env) (objectStore, error) {
	switch env.StringOr("SOCIAL_DRAFT_STORAGE_BACKEND", "s3") {
	case "vercel-blob":
		return newVercelBlobStore(env["BLOB_READ_WRITE_TOKEN"])
	case "s3":
	default:
		return nil, errUnavailable
	}
	endpoint, err := url.Parse(env["SOCIAL_DRAFT_S3_ENDPOINT"])
	if err != nil || endpoint.Scheme != "https" || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.ForceQuery || endpoint.Fragment != "" {
		return nil, errUnavailable
	}
	for _, key := range []string{"BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "REGION"} {
		if env["SOCIAL_DRAFT_S3_"+key] == "" {
			return nil, errUnavailable
		}
	}
	return newS3Store(storageConfig{Endpoint: endpoint.String(),
		Bucket: env["SOCIAL_DRAFT_S3_BUCKET"], AccessKeyID: env["SOCIAL_DRAFT_S3_ACCESS_KEY_ID"],
		SecretAccessKey: env["SOCIAL_DRAFT_S3_SECRET_ACCESS_KEY"], Region: env["SOCIAL_DRAFT_S3_REGION"],
	}), nil
}

func newService(db *sqlitedb.DB, key []byte) (*Service, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Service{db: db, cipher: gcm}, nil
}

func encode(value any) []byte {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(value)
	return bytes.TrimSuffix(buffer.Bytes(), []byte("\n"))
}

func (s *Service) openMetadata(owner, id string, data []byte) ([]byte, error) {
	size := s.cipher.NonceSize()
	if len(data) < size {
		return nil, errUnavailable
	}
	return s.cipher.Open(nil, data[:size], data[size:], encode([]any{"socialdraft", 1, owner, id, "metadata", 0}))
}

func (s *Service) sealMetadata(owner, id string, data []byte) ([]byte, error) {
	nonce := make([]byte, s.cipher.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return s.cipher.Seal(nonce, nonce, data, encode([]any{"socialdraft", 1, owner, id, "metadata", 0})), nil
}
