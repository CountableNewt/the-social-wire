package backend

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
)

// Standard PDSs reject explicit validation of uninstalled schemas. The default
// validates known schemas and accepts unknown ones without disabling validation.
func installedSchemaPDS(t *testing.T, fixture *repoFixture, writes map[string]int) rpcFunc {
	t.Helper()
	return func(ctx context.Context, did, method, nsid string, query url.Values, body []byte) ([]byte, error) {
		if method == http.MethodPost {
			var input struct {
				Collection string `json:"collection"`
				Validate   *bool  `json:"validate"`
			}
			if err := json.Unmarshal(body, &input); err != nil {
				return nil, err
			}
			if input.Validate != nil && !*input.Validate {
				t.Fatal("PDS schema validation must not be disabled")
			}
			if input.Collection == scheduling.SocialCollection {
				if input.Validate == nil || !*input.Validate {
					t.Fatal("Bluesky posts must explicitly validate")
				}
			} else if input.Validate != nil && *input.Validate {
				return nil, &oauthclient.XRPCError{Status: http.StatusBadRequest, Code: "InvalidRecord"}
			}
			writes[input.Collection]++
		}
		return fixture.call(ctx, did, method, nsid, query, body)
	}
}

func TestScheduleLifecycleWithUninstalledCustomLexicons(t *testing.T) {
	ctx := t.Context()
	store, err := scheduledata.Open(ctx, ":memory:", "test-secret", true)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	fixture := &repoFixture{records: map[string]storedRecord{}}
	writes := map[string]int{}
	service := &Service{store: store, pds: pds{rpc: installedSchemaPDS(t, fixture, writes), isNotFound: func(err error) bool { return errors.Is(err, errMissing) }}, submissionSecret: sha256.Sum256([]byte("secret")), logger: slog.Default()}
	const did = "did:plc:delegated"
	future := time.Now().Add(time.Hour).Truncate(15 * time.Minute)
	record := func(key string, at time.Time) scheduling.Record {
		return scheduling.Record{"$type": scheduling.ScheduleCollection, "scheduledAt": scheduling.ScheduleTimestamp(at), "status": "scheduled", "recordType": scheduling.SocialCollection, "publishRkey": key, "posts": []any{map[string]any{"text": "Scheduled delegated post"}}}
	}
	created, err := service.create(ctx, did, record("stable-post", future))
	if err != nil {
		t.Fatal(err)
	}
	job, err := store.ScheduleJob(ctx, did, created.RKey)
	if err != nil || job == nil || job.Status != scheduling.StatusScheduled || job.PublishRKey != created.Record.Text("publishRkey") {
		t.Fatalf("schedule was not queued: %+v %v", job, err)
	}
	if writes[scheduling.CalendarCollection] != 1 || writes[scheduling.ScheduleCollection] != 1 {
		t.Fatalf("missing PDS writes: %v", writes)
	}
	if _, err := service.edit(ctx, did, created.RKey, record(created.Record.Text("publishRkey"), future.Add(15*time.Minute))); err != nil {
		t.Fatal(err)
	}
	jobs, err := store.ClaimDueJobs(ctx, scheduling.ScheduleTimestamp(future.Add(16*time.Minute)), 1)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("schedule was not claimable: %+v %v", jobs, err)
	}
	if err := service.publish(ctx, jobs[0], future.Add(16*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if writes[scheduling.SocialCollection] != 1 {
		t.Fatalf("post was not published: %v", writes)
	}
	second, err := service.create(ctx, did, record("cancel-post", future))
	if err != nil {
		t.Fatal(err)
	}
	canceled, err := service.edit(ctx, did, second.RKey, nil)
	if err != nil || canceled.Status != scheduling.StatusCanceled {
		t.Fatalf("cancel failed: %+v %v", canceled, err)
	}
}

func TestCustomDocumentWritesUseDefaultPDSValidation(t *testing.T) {
	fixture := &repoFixture{records: map[string]storedRecord{}}
	writes := map[string]int{}
	client := pds{rpc: installedSchemaPDS(t, fixture, writes)}
	record := scheduling.Record{"$type": scheduling.DocumentCollection, "title": "An article"}
	first, err := client.write(t.Context(), "did:plc:viewer", scheduling.DocumentCollection, "article", record, nil)
	if err != nil {
		t.Fatal(err)
	}
	previous := &storedRecord{recordRef: first, Value: record}
	if _, err := client.write(t.Context(), "did:plc:viewer", scheduling.DocumentCollection, "article", record, previous); err != nil {
		t.Fatal(err)
	}
	if writes[scheduling.DocumentCollection] != 2 {
		t.Fatalf("create/update writes: %v", writes)
	}
}
