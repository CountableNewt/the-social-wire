package drafts

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

type testObjects map[string][]byte

func (store testObjects) Put(_ context.Context, key string, body io.ReadSeeker, _ int64) error {
	data, err := io.ReadAll(body)
	if err == nil {
		store[key] = data
	}
	return err
}
func (store testObjects) Get(_ context.Context, key string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(store[key])), nil
}
func (store testObjects) Delete(_ context.Context, key string) error {
	delete(store, key)
	return nil
}

func TestPrivateAttachmentLifecycle(t *testing.T) {
	db, err := sqlitedb.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	if err := Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	service, err := newService(db, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	objects := testObjects{}
	service.objects = objects
	image := []byte("GIF87afixture")
	digest := sha256.Sum256(image)
	owner, id := "did:plc:viewer", "00000000-0000-0000-0000-000000000001"
	attachment := asset{ID: id, Name: "fixture.gif", ContentType: "image/gif", SHA256: hex.EncodeToString(digest[:]), Kind: "gif", ByteLength: int64(len(image))}
	input := manifestInput{ID: "aaaaaaaaaaaaa", Refs: []manifestRef{{AssetID: id, Role: "gif", Ref: "fixture"}}}
	if result, err := service.reserve(ctx, owner, attachment); err != nil || result.State != "reserved" {
		t.Fatalf("reserve = %#v, %v", result, err)
	}
	if _, err := service.putManifest(ctx, owner, input, false); !errors.Is(err, errPending) {
		t.Fatalf("binding while reserved returned %v", err)
	}
	if result, err := service.upload(ctx, owner, id, bytes.NewReader(image), int64(len(image))); err != nil || result.State != "ready" {
		t.Fatalf("upload = %#v, %v", result, err)
	}
	for _, raw := range objects {
		if bytes.Contains(raw, image) || !bytes.HasPrefix(raw, fileMagic) {
			t.Fatal("object store received plaintext or incompatible framing")
		}
	}
	saved, err := service.putManifest(ctx, owner, input, false)
	if err != nil || saved.Revision != 1 || len(saved.Attachments) != 1 {
		t.Fatalf("manifest = %#v, %v", saved, err)
	}
	file, _, err := service.download(ctx, owner, id)
	if err != nil {
		t.Fatal(err)
	}
	actual, err := io.ReadAll(file)
	discard(file)
	if err != nil || !bytes.Equal(actual, image) {
		t.Fatalf("download = %q, %v", actual, err)
	}
	input.Expected = 1
	input.Refs = nil
	if _, err := service.putManifest(ctx, owner, input, true); err != nil {
		t.Fatal(err)
	}
	if err := service.cleanup(ctx, 10); err != nil {
		t.Fatal(err)
	}
	if len(objects) != 0 {
		t.Fatal("retired object was retained")
	}
	if _, err := service.reserve(ctx, owner, attachment); !errors.Is(err, errRetired) {
		t.Fatalf("retired identifier could be reused: %v", err)
	}
}

func TestReadyAttachmentMissingBytesCanRecover(t *testing.T) {
	service, ctx, owner, attachment, data, objects := chunkFixture(t)
	if _, err := service.upload(ctx, owner, attachment.ID, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatal(err)
	}

	var logs bytes.Buffer
	oldLogger := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(oldLogger) })
	for _, test := range []struct {
		status                  int
		code, phase, diagnostic string
	}{
		{http.StatusNotFound, "AttachmentBytesMissing", "object_read", "OBJECT_NOT_FOUND"},
		{http.StatusForbidden, "Unavailable", "object_read", "403"},
		{http.StatusServiceUnavailable, "Unavailable", "object_read", "503"},
		{http.StatusOK, "Unavailable", "decrypt", "UNKNOWN"},
	} {
		logs.Reset()
		service.objects = blobTestStore(t, func(*http.Request) (*http.Response, error) {
			return blobTestResponse(test.status, ""), nil
		})
		_, _, err := service.download(ctx, owner, attachment.ID)
		if err == nil {
			t.Fatal("returned missing bytes")
		}
		response := httptest.NewRecorder()
		if err := socialFailure(response, err); err != nil {
			t.Fatal(err)
		}
		var failure struct{ Error string }
		if json.Unmarshal(response.Body.Bytes(), &failure) != nil || response.Code != http.StatusServiceUnavailable || failure.Error != test.code {
			t.Fatalf("upstream %d: response %d %s", test.status, response.Code, response.Body)
		}
		var record map[string]any
		if json.Unmarshal(logs.Bytes(), &record) != nil || record["phase"] != test.phase || record["error_code"] != test.diagnostic {
			t.Fatalf("upstream %d: unexpected diagnostic %s", test.status, logs.String())
		}
		for _, sensitive := range []string{owner, attachment.ID, attachment.SHA256, attachment.Name} {
			if strings.Contains(logs.String(), sensitive) {
				t.Fatal("logged private attachment metadata")
			}
		}

	}
	service.objects = objects
	f, value, err := service.download(ctx, owner, attachment.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer discard(f)
	got, err := io.ReadAll(f)
	if err != nil || value.State != "ready" || !bytes.Equal(got, data) {
		t.Fatal("could not resume the original ready attachment", err)
	}
}

func TestS3GetClassifiesOnlyMissingKey(t *testing.T) {
	for _, tc := range []struct {
		code    string
		status  int
		missing bool
	}{
		{"NoSuchKey", http.StatusNotFound, true},
		{"NoSuchBucket", http.StatusNotFound, false},
		{"AccessDenied", http.StatusForbidden, false},
	} {
		t.Run(tc.code, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/xml")
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, "<Error><Code>"+tc.code+"</Code></Error>")
			}))
			defer server.Close()
			store := newS3Store(storageConfig{Endpoint: server.URL, Bucket: "bucket", Region: "us-east-1", AccessKeyID: "test", SecretAccessKey: "test"})
			if _, err := store.Get(t.Context(), "fixture"); err == nil || errors.Is(err, os.ErrNotExist) != tc.missing {
				t.Fatal("wrong S3 object classification", err)
			}
		})
	}
}
