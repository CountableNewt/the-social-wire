package sqlitedb

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	turso "turso.tech/database/tursogo-serverless"
)

// A completed cursor may arrive before its HTTP response finishes. Waiting for
// that response tail must not turn already-completed SQL into a failed query.
func TestTursoCompletedCursorDoesNotWaitForHTTPEOF(t *testing.T) {
	const cursor = "{\"baton\":\"retained\"}\n" +
		"{\"type\":\"step_begin\",\"step\":0,\"cols\":[{\"name\":\"one\"}]}\n" +
		"{\"type\":\"row\",\"row\":[{\"type\":\"integer\",\"value\":\"1\"}]}\n" +
		"{\"type\":\"step_end\",\"affected_row_count\":0}\n" +
		"{\"type\":\"step_begin\",\"step\":1,\"cols\":[]}\n" +
		"{\"type\":\"step_end\",\"affected_row_count\":0}\n" +
		"{\"type\":\"replication_index\",\"replication_index\":null}\n"
	testTursoCursorResult(t, cursor, true)
}

func TestTursoCursorFramingDoesNotAcceptInvalidSQLResults(t *testing.T) {
	for _, test := range []struct{ name, entries string }{
		{"premature-terminator", "{\"type\":\"replication_index\"}\n"},
		{"malformed-entry", "{invalid}\n{\"type\":\"replication_index\"}\n"},
		{"unfinished-step", "{\"type\":\"step_begin\",\"step\":0,\"cols\":[]}\n{\"type\":\"replication_index\"}\n"},
		{"failed-step", "{\"type\":\"step_error\",\"step\":0,\"error\":{\"message\":\"failed\",\"code\":\"SQLITE_ERROR\"}}\n{\"type\":\"replication_index\"}\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			testTursoCursorResult(t, "{\"baton\":\"retained\"}\n"+test.entries, false)
		})
	}
}

func testTursoCursorResult(t *testing.T, cursor string, success bool) {
	t.Helper()
	var body *heldTursoCursorBody
	transport := tursoRoundTrip(func(r *http.Request) (*http.Response, error) {
		var response io.ReadCloser
		if r.URL.Path == "/v3/cursor" {
			body = &heldTursoCursorBody{Reader: strings.NewReader(cursor), ctx: r.Context()}
			response = body
		} else {
			var request struct {
				Requests []struct {
					Type string `json:"type"`
				} `json:"requests"`
			}
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Fatal(err)
			}
			results := make([]map[string]any, 0, len(request.Requests))
			for _, q := range request.Requests {
				results = append(results, map[string]any{"type": "ok", "response": map[string]any{"type": q.Type, "is_autocommit": true}})
			}
			encoded, _ := json.Marshal(map[string]any{"baton": "retained", "results": results})
			response = io.NopCloser(strings.NewReader(string(encoded)))
		}
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: response}, nil
	})
	client := &http.Client{Transport: &tursoTransport{origin: "fixture.example", next: transport}}
	connection, err := turso.NewConnector("https://fixture.example", "fixture").WithHTTPClient(client).WithSessionRetention().OpenConnection(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	ctx, cancel := context.WithTimeout(t.Context(), 250*time.Millisecond)
	defer cancel()
	result, err := connection.ExecuteContext(ctx, "SELECT 1", nil)
	if !success {
		if err == nil || result != nil {
			t.Fatal("invalid cursor was accepted as a successful SQL result")
		}
		return
	}
	if err != nil {
		t.Fatalf("completed cursor waited for HTTP EOF: %v", err)
	}
	if len(result.Rows) != 1 || len(result.Rows[0]) != 1 || result.Rows[0][0] != int64(1) {
		t.Fatalf("unexpected query result: %+v", result)
	}
	if body == nil || !body.closed || body.waitedForEOF || !connection.IsValid() {
		t.Fatal("completed cursor was not released without waiting for its HTTP tail")
	}
}

type heldTursoCursorBody struct {
	io.Reader
	ctx          context.Context
	closed       bool
	waitedForEOF bool
}

func (b *heldTursoCursorBody) Read(p []byte) (int, error) {
	n, err := b.Reader.Read(p)
	if err == io.EOF {
		b.waitedForEOF = true
		<-b.ctx.Done()
		return 0, b.ctx.Err()
	}
	return n, err
}

func (b *heldTursoCursorBody) Close() error {
	b.closed = true
	return nil
}
