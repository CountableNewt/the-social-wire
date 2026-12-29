package sqlitedb

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	turso "turso.tech/database/tursogo-serverless"
)

var ErrRemoteDatabase = errors.New("Turso database operation failed")

const tursoPoolSize = 8

// OpenTurso opens Turso classic libSQL over the official pure-Go HTTP driver.
// It does not create local files, enable WAL, migrate schemas or retry mutations.
func OpenTurso(ctx context.Context, endpoint, token string) (*DB, error) {
	return openTurso(ctx, endpoint, token, &http.Client{Timeout: 20 * time.Second})
}

func openTurso(ctx context.Context, endpoint, token string, client *http.Client) (*DB, error) {
	return openTursoWithIdlePolicy(ctx, endpoint, token, client, retainedSessionMaxIdle, time.Now)
}

func openTursoWithIdlePolicy(ctx context.Context, endpoint, token string, client *http.Client, maxIdle time.Duration, now func() time.Time) (*DB, error) {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" ||
		(parsed.Path != "" && parsed.Path != "/") || parsed.ForceQuery || (parsed.Scheme != "libsql" && parsed.Scheme != "turso" && parsed.Scheme != "https") ||
		strings.TrimSpace(token) != token || token == "" || strings.ContainsAny(token, " \t\r\n") {
		return nil, errors.New("Turso requires an HTTPS endpoint without credentials or parameters and a separate token")
	}
	parsed.Scheme, parsed.Path = "https", ""
	protectedClient := *client
	transport := protectedClient.Transport
	if transport == nil {
		transport = defaultTursoTransport()
	}
	protectedClient.Transport = &tursoTransport{origin: parsed.Host, next: transport}
	protectedClient.CheckRedirect = func(*http.Request, []*http.Request) error { return ErrRemoteDatabase }
	connector := turso.NewConnector(parsed.String(), token).WithHTTPClient(&protectedClient).WithSessionRetention()
	openPool := func(size int) *sql.DB {
		pool := sql.OpenDB(&tursoConnector{connector: connector, maxIdle: maxIdle, now: now})
		pool.SetMaxOpenConns(size)
		pool.SetMaxIdleConns(size)
		pool.SetConnMaxIdleTime(time.Minute)
		// ResetSession checks backend idle time synchronously before reuse, including
		// after a serverless freeze. Keep active sessions warm across requests;
		// total lifetime is only a longer fallback, not the idle-expiry policy.
		pool.SetConnMaxLifetime(5 * time.Minute)
		return pool
	}
	read := openPool(tursoPoolSize)
	if err := read.PingContext(ctx); err != nil {
		_ = read.Close()
		return nil, remoteError(err)
	}
	// Turso admits one writer at a time. As with local SQLite, extra writers wait
	// in this process, where they cannot occupy the connections reads need. The
	// writer connects on first use.
	return &DB{write: openPool(1), read: read, remote: true}, nil
}

// Keep credentials on the explicitly configured origin. Protocol routing that
// requires a different origin must be reviewed, never followed automatically.
type tursoTransport struct {
	origin string
	next   http.RoundTripper
}

func (t *tursoTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.URL.Scheme != "https" || !strings.EqualFold(request.URL.Host, t.origin) || request.URL.User != nil {
		return nil, ErrRemoteDatabase
	}
	response, err := t.next.RoundTrip(request)
	if err == nil && response != nil && response.StatusCode == http.StatusOK && request.URL.Path == "/v3/cursor" && response.Body != nil {
		response.Body = newTursoCursorBody(response.Body)
	}
	return response, err
}

// Driver errors can contain SQL or server messages. Keep errors inspectable
// with errors.Is/As without putting those contents into normal logs/responses.
type tursoError struct{ cause error }

func (e *tursoError) Error() string { return ErrRemoteDatabase.Error() }
func (e *tursoError) Unwrap() error { return e.cause }

func remoteError(err error) error {
	if err == nil {
		return nil
	}
	var safe *tursoError
	if errors.As(err, &safe) {
		return err
	}
	return &tursoError{cause: err}
}
