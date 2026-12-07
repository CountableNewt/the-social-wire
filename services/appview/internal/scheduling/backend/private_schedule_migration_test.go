package backend

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/repo"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
)

type spaceScheduleFixture struct {
	public, private map[string]storedRecord
	corruptRead     bool
}

func fixtureCBOR(v any) repo.Value {
	switch n := v.(type) {
	case string:
		return repo.StringValue(n)
	case bool:
		return repo.BoolValue(n)
	case float64:
		return repo.UnsignedValue(uint64(n))
	case map[string]any:
		m := map[string]repo.Value{}
		for k, v := range n {
			m[k] = fixtureCBOR(v)
		}
		return repo.MapValue(m)
	case []any:
		a := []repo.Value{}
		for _, v := range n {
			a = append(a, fixtureCBOR(v))
		}
		return repo.ArrayValue(a)
	default:
		return repo.Value{}
	}
}
func fixtureRecord(uri string, v scheduling.Record) storedRecord {
	raw, _ := json.Marshal(v)
	var object map[string]any
	_ = json.Unmarshal(raw, &object)
	return storedRecord{recordRef: recordRef{URI: uri, CID: repo.HashCID(repo.EncodeDAGCBOR(fixtureCBOR(object))).String()}, Value: object}
}
func (f *spaceScheduleFixture) rpc(_ context.Context, did, method, nsid string, q url.Values, body []byte) ([]byte, error) {
	values := f.public
	space := strings.HasPrefix(nsid, "com.atproto.space.")
	if space {
		values = f.private
	}
	key := func(c, k string) string {
		if space {
			return spaceURI(did) + "/" + did + "/" + c + "/" + k
		}
		return atproto.BuildRecordURI(did, c, k)
	}
	if method == http.MethodGet {
		switch {
		case strings.HasSuffix(nsid, ".getSpace"):
			return json.Marshal(map[string]any{"space": spaceURI(did), "policy": map[string]string{"$type": "com.atproto.personalspace.policy"}})
		case strings.HasSuffix(nsid, ".getRecord"):
			rec, ok := values[key(q.Get("collection"), q.Get("rkey"))]
			if !ok {
				return nil, &oauthclient.XRPCError{Status: 400, Code: "RecordNotFound"}
			}
			if f.corruptRead && space {
				rec.CID = "wrong"
			}
			return json.Marshal(rec)
		case strings.HasSuffix(nsid, ".listRecords"):
			rows := []any{}
			prefix := key(q.Get("collection"), "")
			for uri, rec := range values {
				if strings.HasPrefix(uri, prefix) {
					if space {
						rows = append(rows, spaceScheduleRecord{storedRecord: rec, Collection: q.Get("collection"), Key: strings.TrimPrefix(uri, prefix)})
					} else {
						rows = append(rows, rec)
					}
				}
			}
			return json.Marshal(map[string]any{"records": rows})
		}
	}
	var w struct {
		Collection, RKey, SwapRecord string
		Record                       scheduling.Record
	}
	if err := json.Unmarshal(body, &w); err != nil {
		return nil, err
	}
	uri := key(w.Collection, w.RKey)
	switch nsid {
	case "com.atproto.space.createRecord", "com.atproto.repo.createRecord":
		if _, ok := values[uri]; ok {
			return nil, &oauthclient.XRPCError{Status: 400, Code: "RecordAlreadyExists"}
		}
		rec := fixtureRecord(uri, w.Record)
		values[uri] = rec
		return json.Marshal(rec.recordRef)
	case "com.atproto.repo.deleteRecord":
		if got, ok := values[uri]; !ok || got.CID != w.SwapRecord {
			return nil, errors.New("swap mismatch")
		}
		delete(values, uri)
		return []byte("{}"), nil
	default:
		return nil, errors.New("unexpected PDS write")
	}
}
func TestPrivateSchedulingMigrationAndReadback(t *testing.T) {
	s, legacy, created := mirrorService(t)
	if _, err := shareRequest(t, s, mirrorOperator, shareBody(created)); err != nil {
		t.Fatal(err)
	}
	f := spaceScheduleFixture{public: map[string]storedRecord{}, private: map[string]storedRecord{}}
	for uri, r := range legacy.records {
		f.public[uri] = fixtureRecord(uri, r.Value)
	}
	published := atproto.BuildRecordURI(mirrorActor, scheduling.SocialCollection, "published")
	f.public[published] = fixtureRecord(published, scheduling.Record{"$type": scheduling.SocialCollection, "text": "keep"})
	raw := pds{rpc: f.rpc, isNotFound: func(err error) bool { return rpcErrorIs(err, "RecordNotFound") }}
	s.pds = raw
	s.pds.private = &privateScheduleStore{public: raw}
	f.corruptRead = true
	if _, err := s.verifyPrivateSchedules(t.Context(), mirrorActor); err == nil {
		t.Fatal("corrupt Space read accepted")
	}
	if _, ok := f.public[created.ScheduleURI]; !ok {
		t.Fatal("deleted before readback")
	}
	f.corruptRead = false
	for _, did := range []string{mirrorActor, mirrorOperator, mirrorActor} {
		report, err := s.verifyPrivateSchedules(t.Context(), did)
		if err != nil || !report.Verified || report.PublicRemaining != 0 {
			t.Fatalf("verification %s: %+v %v", did, report, err)
		}
		if did == mirrorActor && report.Posts != 1 {
			t.Fatal(report)
		}
	}
	if len(f.public) != 3 || f.public[published].Value.Text("text") != "keep" || len(f.private) != 1 {
		t.Fatalf("unexpected records after migration: public %d private %d", len(f.public), len(f.private))
	}
	for uri, record := range legacy.records {
		if record.Value.Text("$type") == scheduling.CalendarCollection && !equalJSON(f.public[uri].Value, record.Value) {
			t.Fatal("migration changed calendar hold", uri)
		}
	}
	uri, _ := atproto.ParseRecordURI(created.ScheduleURI)
	old, err := s.pds.get(t.Context(), mirrorActor, scheduling.ScheduleCollection, uri.RKey)
	if err != nil || old == nil {
		t.Fatal(err)
	}
	edited := maps.Clone(old.Value)
	edited["status"] = "canceled"
	if _, err = s.pds.write(t.Context(), mirrorActor, scheduling.ScheduleCollection, uri.RKey, edited, old); err != nil {
		t.Fatal(err)
	}
	edited["status"] = "scheduled"
	if _, err = s.pds.write(t.Context(), mirrorActor, scheduling.ScheduleCollection, uri.RKey, edited, old); err == nil {
		t.Fatal("stale write succeeded")
	}
	current, err := s.pds.get(t.Context(), mirrorActor, scheduling.ScheduleCollection, uri.RKey)
	if err != nil || current.Value.Text("status") != "canceled" {
		t.Fatal("private revision lost", err)
	}
}

func TestNewPrivateArticleKeepsCalendarHoldPublicAndPublishesDocument(t *testing.T) {
	svc, _, _ := mirrorService(t)
	f := spaceScheduleFixture{public: map[string]storedRecord{}, private: map[string]storedRecord{}}
	raw := pds{rpc: f.rpc, isNotFound: func(err error) bool { return rpcErrorIs(err, "RecordNotFound") }}
	svc.pds = raw
	svc.pds.private = &privateScheduleStore{public: raw}
	future := time.Now().Add(30 * time.Minute).Truncate(15 * time.Minute)
	stamp := scheduling.ScheduleTimestamp(future)
	val := scheduling.Record{"$type": scheduling.ScheduleCollection, "scheduledAt": stamp, "status": "scheduled", "recordType": scheduling.DocumentCollection, "publishRkey": "new-article", "shadowRecord": map[string]any{"$type": scheduling.DocumentCollection, "title": "Private draft", "site": "https://fixture.example", "publishedAt": stamp}}
	result, err := svc.create(t.Context(), mirrorOperator, val)
	if err != nil {
		t.Fatal(err)
	}
	report, err := svc.verifyPrivateSchedules(t.Context(), mirrorOperator)
	if err != nil || !report.Verified || report.Articles != 1 || len(f.public) != 1 || f.public[result.Record.Text("calendarEventUri")].Value.Text("$type") != scheduling.CalendarCollection {
		t.Fatalf("private article verification: %+v %v, public %d", report, err, len(f.public))
	}
	due := future.Add(time.Second)
	jobs, err := svc.store.ClaimDueJobs(t.Context(), scheduling.ScheduleTimestamp(due), 2)
	if err != nil {
		t.Fatal(err)
	}
	for _, job := range jobs {
		if job.DID == mirrorOperator {
			if err := svc.publish(t.Context(), job, due); err != nil {
				t.Fatal(err)
			}
		}
	}
	job, err := svc.store.ScheduleJob(t.Context(), mirrorOperator, result.RKey)
	if err != nil || job == nil || job.Status != scheduling.StatusPublished {
		t.Fatalf("private schedule did not publish: %v %v", job, err)
	}
	doc := f.public[atproto.BuildRecordURI(mirrorOperator, scheduling.DocumentCollection, "new-article")]
	if len(f.public) != 2 || doc.Value.Text("title") != "Private draft" {
		t.Fatalf("unexpected public records: %d", len(f.public))
	}
}

func TestPrivateMigrationWithoutSchedulerRequiresIndependentProof(t *testing.T) {
	svc, _, _ := mirrorService(t)
	const did = "did:web:unconnected.test"
	call := func() string {
		r := httptest.NewRequest(http.MethodPost, "/xrpc/at.skej.schedule.migratePrivate", strings.NewReader("{}"))
		r.Header.Set("Content-Type", "application/json")
		r = r.WithContext(reqctx.WithAuth(r.Context(), &reqctx.Auth{DID: did}))
		err := svc.migratePrivate(httptest.NewRecorder(), r)
		var failure *httpx.Error
		if !errors.As(err, &failure) || failure.Status != 409 {
			t.Fatalf("expected a conflict, got %v", err)
		}
		return failure.Name
	}
	if code := call(); code != "SchedulingNotConnectedNoJobs" {
		t.Fatal(code)
	}
	if err := svc.store.BindCalendarMirror(t.Context(), did, atproto.BuildRecordURI(mirrorActor, scheduling.ScheduleCollection, "legacy"), scheduling.ScheduleTimestamp(time.Now())); err != nil {
		t.Fatal(err)
	}
	if code := call(); code != "SchedulingNotConnectedNoJobs" {
		t.Fatal("a calendar mirror blocked schedule migration", code)
	}
}

func TestPreviouslyPrivateCalendarHoldStaysInItsSpace(t *testing.T) {
	f := spaceScheduleFixture{public: map[string]storedRecord{}, private: map[string]storedRecord{}}
	raw := pds{rpc: f.rpc, isNotFound: func(err error) bool { return rpcErrorIs(err, "RecordNotFound") }}
	storage := raw
	storage.private = &privateScheduleStore{public: raw}
	const key = "historical"
	uri := spaceURI(mirrorActor) + "/" + mirrorActor + "/" + scheduling.CalendarCollection + "/" + key
	f.private[uri] = fixtureRecord(uri, scheduling.Record{"$type": scheduling.CalendarCollection, "name": "Private hold"})
	old, err := storage.get(t.Context(), mirrorActor, scheduling.CalendarCollection, key)
	if err != nil || old == nil {
		t.Fatal(old, err)
	}
	edit := maps.Clone(old.Value)
	edit["name"] = "Changed hold"
	if _, err := storage.write(t.Context(), mirrorActor, scheduling.CalendarCollection, key, edit, old); err != nil {
		t.Fatal(err)
	}
	head, err := storage.get(t.Context(), mirrorActor, scheduling.CalendarCollection, key)
	if err != nil || head == nil || head.Value.Text("name") != "Changed hold" || len(f.public) != 0 {
		t.Fatalf("hold location or value changed: %+v %v", head, err)
	}
}

func TestCalendarWriteRejectsOccupiedPublicKey(t *testing.T) {
	f := spaceScheduleFixture{public: map[string]storedRecord{}, private: map[string]storedRecord{}}
	raw := pds{rpc: f.rpc, isNotFound: func(err error) bool { return rpcErrorIs(err, "RecordNotFound") }}
	storage := raw
	storage.private = &privateScheduleStore{public: raw}
	const key = "occupied"
	uri := atproto.BuildRecordURI(mirrorActor, scheduling.CalendarCollection, key)
	f.public[uri] = fixtureRecord(uri, scheduling.Record{"$type": scheduling.CalendarCollection, "name": "Other hold"})
	err := storage.writeCalendar(t.Context(), mirrorActor, key, scheduling.Record{"scheduledAt": scheduling.ScheduleTimestamp(time.Now())})
	if httpx.StatusOf(err) != http.StatusConflict || len(f.private) != 0 || f.public[uri].Value.Text("name") != "Other hold" {
		t.Fatalf("occupied hold changed: %v", err)
	}
}
