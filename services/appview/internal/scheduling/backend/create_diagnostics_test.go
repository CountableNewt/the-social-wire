package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
)

func TestCreateFailureDiagnostics(t *testing.T) {
	for _, phase := range []string{"load", "calendar", "schedule"} {
		t.Run(phase, func(t *testing.T) {
			store, err := scheduledata.Open(t.Context(), ":memory:", "test-secret", true)
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()
			fixture := &repoFixture{records: map[string]storedRecord{}}
			upstream := &oauthclient.XRPCError{Status: 400, Code: "InvalidRequest"}
			rpc := func(ctx context.Context, actor, method, nsid string, query url.Values, body []byte) ([]byte, error) {
				if phase == "load" && nsid == "com.atproto.repo.listRecords" {
					return nil, upstream
				}
				if method == http.MethodPost {
					var write struct{ Collection string }
					if err := json.Unmarshal(body, &write); err != nil {
						return nil, err
					}
					if phase == "calendar" && write.Collection == scheduling.CalendarCollection || phase == "schedule" && write.Collection == scheduling.ScheduleCollection {
						return nil, upstream
					}
				}
				return fixture.call(ctx, actor, method, nsid, query, body)
			}
			var logs bytes.Buffer
			service := &Service{store: store, pds: pds{rpc: rpc, isNotFound: func(err error) bool { return err == errMissing }}, submissionSecret: sha256.Sum256([]byte("secret")), logger: slog.New(slog.NewJSONHandler(&logs, nil))}
			stamp := scheduling.ScheduleTimestamp(time.Now().Add(time.Hour).Truncate(15 * time.Minute))
			record := scheduling.Record{"$type": "at.skej.schedule", "scheduledAt": stamp, "status": "scheduled", "recordType": "app.bsky.feed.post", "publishRkey": "private-publish-key", "posts": []any{map[string]any{"text": "private post text"}}}
			_, failure := service.create(t.Context(), "did:plc:private-account", record)
			var extracted *oauthclient.XRPCError
			if !errors.Is(failure, upstream) || !errors.As(failure, &extracted) {
				t.Fatalf("lost upstream identity: %v", failure)
			}
			service.logCreateFailure(t.Context(), failure)
			var entry map[string]any
			if err := json.Unmarshal(logs.Bytes(), &entry); err != nil {
				t.Fatalf("missing diagnostic: %v (%s)", err, logs.String())
			}
			if entry["phase"] != phase || entry["upstream_status"] != float64(400) || entry["error_code"] != "InvalidRequest" || entry["response_status"] != float64(502) {
				t.Fatalf("wrong diagnostic: %s", logs.String())
			}
			for _, private := range []string{"did:plc:private-account", "private post text", "private-publish-key"} {
				if strings.Contains(logs.String(), private) {
					t.Fatalf("private content in diagnostics: %s", logs.String())
				}
			}
		})
	}
}

func TestCreateFailureLogPrivacy(t *testing.T) {
	var logs bytes.Buffer
	service := &Service{logger: slog.New(slog.NewJSONHandler(&logs, nil))}
	upstream := &oauthclient.XRPCError{Status: 403, Code: "private-token-and-account"}
	service.logCreateFailure(t.Context(), &scheduleCreateError{phase: "calendar", cause: upstream})
	if strings.Contains(logs.String(), upstream.Code) || !strings.Contains(logs.String(), `"error_code":"unknown"`) {
		t.Fatalf("unsafe error code: %s", logs.String())
	}
	service.logCreateFailure(t.Context(), &scheduleCreateError{phase: "queue", cause: errors.New("private database URL and tokens")})
	if strings.Contains(logs.String(), "private database") {
		t.Fatalf("logged private cause: %s", logs.String())
	}
	service.logCreateFailure(t.Context(), &scheduleCreateError{phase: "lease", cause: context.DeadlineExceeded})
	if !strings.Contains(logs.String(), `"error_code":"deadline_exceeded"`) {
		t.Fatalf("missing timeout classification: %s", logs.String())
	}
}

func TestCreateFailurePreservesPublicErrorMapping(t *testing.T) {
	for _, code := range []string{"InvalidSwap", "RecordNotFound"} {
		expected := map[string]int{"InvalidSwap": 409, "RecordNotFound": 404}[code]
		wrapped := &scheduleCreateError{phase: "schedule", cause: &oauthclient.XRPCError{Status: 400, Code: code}}
		if got := responseStatus(safeScheduleError(wrapped)); got != expected {
			t.Fatalf("%s: got %d, want %d", code, got, expected)
		}
	}
	api := httpx.Named(409, "ScheduleChanged", "private diagnostic")
	wrapped := &scheduleCreateError{phase: "lease", cause: api}
	if safeScheduleError(wrapped) != api {
		t.Fatal("wrapped public error was replaced")
	}
}
