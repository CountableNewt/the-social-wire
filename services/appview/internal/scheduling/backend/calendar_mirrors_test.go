package backend

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
)

const mirrorActor = "did:web:brand.test"
const mirrorOperator = "did:web:operator.test"

func mirrorService(t *testing.T) (*Service, *repoFixture, summary) {
	t.Helper()
	ctx := t.Context()
	store, err := scheduledata.Open(ctx, ":memory:", "test-secret", true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	fixture := &repoFixture{records: map[string]storedRecord{}}
	s := &Service{store: store, pds: pds{rpc: func(ctx context.Context, did, method, nsid string, query url.Values, body []byte) ([]byte, error) {
		data, err := fixture.call(ctx, did, method, nsid, query, body)
		if errors.Is(err, errMissing) {
			return nil, &oauthclient.XRPCError{Status: http.StatusBadRequest, Code: "RecordNotFound"}
		}
		return data, err
	}, isNotFound: func(err error) bool {
		var response *oauthclient.XRPCError
		return errors.As(err, &response) && (response.Status == http.StatusNotFound || response.Code == "RecordNotFound")
	}}, logger: slog.Default()}
	for _, did := range []string{mirrorActor, mirrorOperator} {
		if err := store.UpsertManagedAccount(ctx, scheduledata.ManagedAccount{DID: did, Status: "active"}, scheduling.ScheduleTimestamp(time.Now())); err != nil {
			t.Fatal(err)
		}
	}
	future := time.Now().Add(time.Hour).Truncate(15 * time.Minute)
	created, err := s.create(ctx, mirrorActor, scheduling.Record{"$type": scheduling.ScheduleCollection, "scheduledAt": scheduling.ScheduleTimestamp(future), "status": "scheduled", "recordType": scheduling.SocialCollection, "publishRkey": "post-one", "posts": []any{map[string]any{"text": "A scheduled post"}}})
	if err != nil {
		t.Fatal(err)
	}
	return s, fixture, created
}
func shareRequest(t *testing.T, s *Service, did, body string) (*httptest.ResponseRecorder, error) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/xrpc/at.skej.schedule.share", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if did != "" {
		req = req.WithContext(reqctx.WithAuth(req.Context(), &reqctx.Auth{DID: did}))
	}
	w := httptest.NewRecorder()
	err := s.shareCalendar(w, req)
	return w, err
}
func shareBody(created summary) string {
	uri := created.ScheduleURI
	body, _ := json.Marshal(map[string]string{"scheduleUri": uri, "calendarShareProof": created.CalendarShareProof})
	return string(body)
}
func TestCalendarShareOperatorIdentityIdempotencyAndCanonicalLink(t *testing.T) {
	s, f, created := mirrorService(t)
	if _, err := shareRequest(t, s, mirrorOperator, `{"scheduleUri":"`+created.ScheduleURI+`"}`); err == nil {
		t.Fatal("missing private share proof accepted")
	}
	original := f.records[created.ScheduleURI]
	before := f.creates
	w, err := shareRequest(t, s, mirrorOperator, shareBody(created))
	if err != nil || w.Code != http.StatusOK {
		t.Fatalf("share: %d %s %v", w.Code, w.Body, err)
	}
	var result calendarShareResult
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.OperatorDID != mirrorOperator || result.SharingStatus != "shared" || result.MirrorEventCID == "" {
		t.Fatalf("unexpected result %+v", result)
	}
	event := f.records[result.MirrorEventURI]
	if event.Value.Text("$type") != scheduling.CalendarCollection || !containsScheduleURI(event.Value, created.ScheduleURI) {
		t.Fatalf("mirror lacks standard schedule link: %+v", event)
	}
	if f.records[created.ScheduleURI].CID != original.CID || f.creates != before+1 {
		t.Fatal("sharing mutated source or created extra records")
	}
	if w, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil || w.Code != 200 || f.creates != before+1 {
		t.Fatalf("retry duplicated event: %v", err)
	}
	jobs, err := s.store.ListScheduleJobs(t.Context(), mirrorOperator)
	if err != nil || len(jobs) != 0 {
		t.Fatalf("mirror created publishing jobs %v %v", jobs, err)
	}
	if w, err := shareRequest(t, s, mirrorActor, shareBody(created)); err != nil || w.Code != 200 || f.creates != before+1 {
		t.Fatal("primary backfill must reuse its canonical event without a mirror")
	}
	if _, err := shareRequest(t, s, "", shareBody(created)); err == nil {
		t.Fatal("unauthenticated sharing accepted")
	}
	w, err = shareRequest(t, s, mirrorOperator, `{"scheduleUri":"`+created.ScheduleURI+`","calendarShareProof":"`+created.CalendarShareProof+`","operatorDid":"did:web:forged.test"}`)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result.OperatorDID != mirrorOperator {
		t.Fatal("operator identity was taken from request body")
	}
	for uri := range f.records {
		if strings.Contains(uri, "did:web:forged.test") {
			t.Fatal("wrote to body-selected operator")
		}
	}
}
func TestCalendarShareRescheduleCancelAndRetry(t *testing.T) {
	s, f, created := mirrorService(t)
	ctx := t.Context()
	fail := true
	originalRPC := s.pds.rpc
	s.pds.rpc = func(ctx context.Context, did, method, nsid string, q url.Values, b []byte) ([]byte, error) {
		if did == mirrorOperator && method == http.MethodPost && fail {
			return nil, errors.New("temporary operator PDS failure")
		}
		return originalRPC(ctx, did, method, nsid, q, b)
	}
	w, err := shareRequest(t, s, mirrorOperator, shareBody(created))
	if err != nil || w.Code != 202 {
		t.Fatalf("partial share did not persist pending: %d %v", w.Code, err)
	}
	due, err := s.store.CalendarMirrorsDue(ctx, scheduling.ScheduleTimestamp(time.Now().Add(2*time.Minute)), 10)
	if err != nil || len(due) != 1 {
		t.Fatalf("missing retry binding %+v %v", due, err)
	}
	fail = false
	if _, err := s.syncCalendarMirror(ctx, due[0]); err != nil {
		t.Fatal(err)
	}
	update := created.Record
	update["scheduledAt"] = scheduling.ScheduleTimestamp(time.Now().Add(2 * time.Hour).Truncate(15 * time.Minute))
	edited, err := s.edit(ctx, mirrorActor, created.RKey, update)
	if err != nil {
		t.Fatal(err)
	}
	mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
	if f.records[mirrorURI].Value.Text("startsAt") != edited.ScheduledAt {
		t.Fatal("immediate reschedule did not converge")
	}
	if _, err := s.edit(ctx, mirrorActor, created.RKey, nil); err != nil {
		t.Fatal(err)
	}
	if f.records[mirrorURI].Value.Text("status") != scheduling.CalendarCollection+"#cancelled" {
		t.Fatal("cancel did not converge")
	}
}
func TestCalendarShareRejectsForgedSourceAndPreservesLegacyTime(t *testing.T) {
	s, f, created := mirrorService(t)
	ctx := t.Context()
	eventURI := created.Record.Text("calendarEventUri")
	event := f.records[eventURI]
	event.Value["startsAt"] = "2020-01-01T12:07:00Z"
	event.Value["endsAt"] = "2020-01-01T12:37:00Z"
	f.records[eventURI] = event
	w, err := shareRequest(t, s, mirrorOperator, shareBody(created))
	if err != nil || w.Code != 200 {
		t.Fatalf("legacy off-grid event rejected: %v", err)
	}
	uri := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
	if f.records[uri].Value.Text("startsAt") != "2020-01-01T12:07:00Z" {
		t.Fatal("legacy time rewritten")
	}
	event.Value["uris"] = []any{map[string]any{"uri": "at://did:web:forged.test/at.skej.schedule/other"}}
	f.records[eventURI] = event
	if _, _, err := s.calendarMirrorSource(ctx, created.ScheduleURI); err == nil {
		t.Fatal("forged authoritative link accepted")
	}
	for _, raw := range []string{created.ScheduleURI + "/extra", strings.Replace(created.ScheduleURI, scheduling.ScheduleCollection, scheduling.CalendarCollection, 1), "https://brand.test/schedule"} {
		if _, err := sourceSchedule(raw); err == nil {
			t.Fatalf("invalid source accepted %q", raw)
		}
	}
}

func TestCalendarMirrorSourceRaceAndOperatorLeasePreventStaleWrites(t *testing.T) {
	s, f, created := mirrorService(t)
	ctx := t.Context()
	binding := scheduledata.CalendarMirror{OperatorDID: mirrorOperator, ScheduleURI: created.ScheduleURI}
	if err := s.store.BindCalendarMirror(ctx, mirrorOperator, created.ScheduleURI, scheduling.ScheduleTimestamp(time.Now())); err != nil {
		t.Fatal(err)
	}
	held, err := s.store.ClaimActorLease(ctx, "calendar-mirror", mirrorOperator, "another-owner", time.Now().UnixMicro(), time.Now().Add(time.Minute).UnixMicro(), 0)
	if err != nil || !held {
		t.Fatal("unable to hold mirror lease")
	}
	if _, err := s.syncCalendarMirror(ctx, binding); err == nil {
		t.Fatal("concurrent operator write accepted")
	}
	if err := s.store.ReleaseActorLease(ctx, "calendar-mirror", mirrorOperator, "another-owner"); err != nil {
		t.Fatal(err)
	}
	originalRPC := s.pds.rpc
	changed := false
	eventURI := created.Record.Text("calendarEventUri")
	s.pds.rpc = func(ctx context.Context, did, method, nsid string, q url.Values, b []byte) ([]byte, error) {
		if !changed && did == mirrorOperator && nsid == "com.atproto.repo.getRecord" {
			changed = true
			event := f.records[eventURI]
			event.CID = "new-source-version"
			event.Value["name"] = "Renamed source"
			f.records[eventURI] = event
		}
		return originalRPC(ctx, did, method, nsid, q, b)
	}
	if _, err := s.syncCalendarMirror(ctx, binding); err == nil {
		t.Fatal("raced source version accepted")
	}
	mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
	if _, ok := f.records[mirrorURI]; ok {
		t.Fatal("stale mirror written")
	}
	if _, err := s.syncCalendarMirror(ctx, binding); err != nil {
		t.Fatal(err)
	}
	if f.records[mirrorURI].Value.Text("name") != "Renamed source" {
		t.Fatal("retry did not converge to latest source")
	}
}

func TestCalendarMirrorKeysAreDeterministicStandardTIDs(t *testing.T) {
	first := mirrorKey("at://did:web:brand.test/at.skej.schedule/first")
	if !scheduling.ValidTID(first) || first != mirrorKey("at://did:web:brand.test/at.skej.schedule/first") || first == mirrorKey("at://did:web:brand.test/at.skej.schedule/second") {
		t.Fatalf("invalid deterministic mirror key %q", first)
	}
}
func TestCalendarShareRejectsQueryAndNonJSONMediaType(t *testing.T) {
	s, _, created := mirrorService(t)
	for _, spec := range []struct{ query, media string }{{"?operatorDid=forged", "application/json"}, {"", "text/plain"}, {"", ""}} {
		req := httptest.NewRequest(http.MethodPost, "/xrpc/at.skej.schedule.share"+spec.query, strings.NewReader(shareBody(created)))
		req.Header.Set("Content-Type", spec.media)
		req = req.WithContext(reqctx.WithAuth(req.Context(), &reqctx.Auth{DID: mirrorOperator}))
		if err := s.shareCalendar(httptest.NewRecorder(), req); err == nil {
			t.Fatalf("invalid transport accepted %+v", spec)
		}
	}
}
func TestCalendarMirrorFailureDoesNotBlockAuthoritativeCancel(t *testing.T) {
	s, f, created := mirrorService(t)
	ctx := t.Context()
	if _, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil {
		t.Fatal(err)
	}
	originalRPC := s.pds.rpc
	s.pds.rpc = func(ctx context.Context, did, method, nsid string, q url.Values, b []byte) ([]byte, error) {
		if did == mirrorOperator && method == http.MethodPost {
			return nil, errors.New("operator unavailable")
		}
		return originalRPC(ctx, did, method, nsid, q, b)
	}
	if _, err := s.edit(ctx, mirrorActor, created.RKey, nil); err != nil {
		t.Fatalf("mirror failure blocked authoritative cancel: %v", err)
	}
	if f.records[created.ScheduleURI].Value.Status() != scheduling.StatusCanceled {
		t.Fatal("source schedule not canceled")
	}
	mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
	if f.records[mirrorURI].Value.Text("status") == scheduling.CalendarCollection+"#cancelled" {
		t.Fatal("fixture failure did not leave partial sharing")
	}
	s.pds.rpc = originalRPC
	bindings, err := s.store.CalendarMirrorsDue(ctx, scheduling.ScheduleTimestamp(time.Now().Add(2*time.Minute)), 10)
	if err != nil || len(bindings) != 1 {
		t.Fatalf("retry missing: %v", err)
	}
	if _, err := s.syncCalendarMirror(ctx, bindings[0]); err != nil {
		t.Fatal(err)
	}
	if f.records[mirrorURI].Value.Text("status") != scheduling.CalendarCollection+"#cancelled" {
		t.Fatal("cancellation retry did not converge")
	}
}

func TestDeletedAuthoritativeCalendarSourceCancelsOnlyManagedMirrorAndRestores(t *testing.T) {
	for _, deletedCollection := range []string{scheduling.ScheduleCollection, scheduling.CalendarCollection} {
		t.Run(deletedCollection, func(t *testing.T) {
			s, f, created := mirrorService(t)
			ctx := t.Context()
			if _, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil {
				t.Fatal(err)
			}
			binding := scheduledata.CalendarMirror{OperatorDID: mirrorOperator, ScheduleURI: created.ScheduleURI}
			mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
			before := f.records[mirrorURI]
			sourceURI := atproto.BuildRecordURI(mirrorActor, deletedCollection, created.RKey)
			source := f.records[sourceURI]
			delete(f.records, sourceURI)
			if _, err := s.syncCalendarMirror(ctx, binding); err != nil {
				t.Fatal(err)
			}
			canceled := f.records[mirrorURI]
			if canceled.Value.Text("status") != scheduling.CalendarCollection+"#cancelled" || canceled.Value.Text("startsAt") != before.Value.Text("startsAt") || !containsScheduleURI(canceled.Value, created.ScheduleURI) {
				t.Fatalf("historical mirror was not safely canceled %+v", canceled)
			}
			creates := f.creates
			if _, err := s.syncCalendarMirror(ctx, binding); err != nil || f.creates != creates {
				t.Fatalf("deletion retry was not idempotent: %v", err)
			}
			f.records[sourceURI] = source
			if _, err := s.syncCalendarMirror(ctx, binding); err != nil {
				t.Fatal(err)
			}
			if f.records[mirrorURI].Value.Text("status") != before.Value.Text("status") {
				t.Fatal("restored source did not restore mirror")
			}
		})
	}
}
func TestUnverifiedCalendarSourceFailuresNeverCancelMirror(t *testing.T) {
	for _, failure := range []string{"transport", "reauth", "malformed-event", "malformed-schedule", "missing-local-job", "generic-404"} {
		t.Run(failure, func(t *testing.T) {
			s, f, created := mirrorService(t)
			ctx := t.Context()
			if _, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil {
				t.Fatal(err)
			}
			binding := scheduledata.CalendarMirror{OperatorDID: mirrorOperator, ScheduleURI: created.ScheduleURI}
			mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
			before := f.records[mirrorURI].CID
			switch failure {
			case "missing-local-job":
				if err := s.store.DeleteScheduleJob(ctx, mirrorActor, created.RKey); err != nil {
					t.Fatal(err)
				}
				delete(f.records, created.ScheduleURI)
			case "transport", "reauth", "generic-404":
				originalRPC := s.pds.rpc
				s.pds.rpc = func(ctx context.Context, did, method, nsid string, q url.Values, b []byte) ([]byte, error) {
					if did == mirrorActor && nsid == "com.atproto.repo.getRecord" {
						if failure == "generic-404" {
							return nil, &oauthclient.XRPCError{Status: http.StatusNotFound, Code: "UpstreamUnavailable"}
						}
						return nil, errors.New(failure)
					}
					return originalRPC(ctx, did, method, nsid, q, b)
				}
			case "malformed-event":
				uri := created.Record.Text("calendarEventUri")
				event := f.records[uri]
				event.Value["uris"] = []any{}
				f.records[uri] = event
			case "malformed-schedule":
				source := f.records[created.ScheduleURI]
				source.Value["calendarEventUri"] = "at://did:web:forged.test/community.lexicon.calendar.event/unrelated"
				f.records[created.ScheduleURI] = source
				delete(f.records, created.Record.Text("calendarEventUri"))
			}
			if _, err := s.syncCalendarMirror(ctx, binding); err == nil {
				t.Fatal("unverified source was accepted")
			}
			if f.records[mirrorURI].CID != before {
				t.Fatal("unverified source failure canceled mirror")
			}
		})
	}
}
func TestDeletedSourceCannotCancelUnmanagedTargetOccupant(t *testing.T) {
	s, f, created := mirrorService(t)
	ctx := t.Context()
	if _, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil {
		t.Fatal(err)
	}
	mirrorURI := atproto.BuildRecordURI(mirrorOperator, scheduling.CalendarCollection, mirrorKey(created.ScheduleURI))
	occupant := f.records[mirrorURI]
	occupant.CID = "unmanaged-version"
	occupant.Value["uris"] = []any{map[string]any{"uri": created.ScheduleURI}}
	f.records[mirrorURI] = occupant
	delete(f.records, created.ScheduleURI)
	if _, err := s.syncCalendarMirror(ctx, scheduledata.CalendarMirror{OperatorDID: mirrorOperator, ScheduleURI: created.ScheduleURI}); err == nil {
		t.Fatal("unmanaged occupant accepted")
	}
	if f.records[mirrorURI].CID != occupant.CID || f.records[mirrorURI].Value.Text("status") == scheduling.CalendarCollection+"#cancelled" {
		t.Fatal("unmanaged target event was changed")
	}
}
