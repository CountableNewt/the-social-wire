package reader

import (
	"context"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
	"github.com/fxamacker/cbor/v2"
)

type spaceReadStateTestRepository struct {
	scope   readstate.SpaceJournalScope
	records map[string]readstate.FetchedRecord
}

func newSpaceReadStateTestRepository() *spaceReadStateTestRepository {
	return &spaceReadStateTestRepository{scope: readstate.SpaceJournalScope{ViewerDID: testViewer, SpaceURI: "at:space/" + testViewer + "/app.thesocialwire.personal/self"}, records: map[string]readstate.FetchedRecord{}}
}
func (r *spaceReadStateTestRepository) ListRecords(_ context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
	records := []readstate.FetchedRecord{}
	for key, record := range r.records {
		if strings.HasPrefix(key, collection+"/") {
			records = append(records, record)
		}
	}
	slices.SortFunc(records, func(a, b readstate.FetchedRecord) int { return strings.Compare(a.URI, b.URI) })
	return readstate.SpaceJournalPage{Records: records}, nil
}
func (r *spaceReadStateTestRepository) GetRecord(_ context.Context, collection, rkey string) (*readstate.FetchedRecord, error) {
	record, ok := r.records[collection+"/"+rkey]
	if !ok {
		return nil, nil
	}
	return &record, nil
}
func spaceReadStateTestCBOR(t *testing.T, value any) []byte {
	t.Helper()
	mode, err := cbor.CanonicalEncOptions().EncMode()
	if err != nil {
		t.Fatal(err)
	}
	data, err := mode.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
func spaceReadStateTestCID(t *testing.T, value any) string {
	t.Helper()
	sum := sha256.Sum256(spaceReadStateTestCBOR(t, value))
	return "b" + strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(append([]byte{1, 0x71, 0x12, 0x20}, sum[:]...)))
}
func (r *spaceReadStateTestRepository) put(t *testing.T, collection, key string, value map[string]any) readstate.Reference {
	t.Helper()
	uri, err := readstate.SpaceJournalRecordURI(r.scope, collection, key)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	reference := readstate.Reference{URI: uri, CID: spaceReadStateTestCID(t, value)}
	r.records[collection+"/"+key] = readstate.FetchedRecord{URI: uri, CID: reference.CID, JSON: raw}
	return reference
}
func (r *spaceReadStateTestRepository) baseline(t *testing.T, operations []readstate.Operation, lastSequence int64, sources []readstate.Reference) {
	t.Helper()
	if operations == nil {
		operations = []readstate.Operation{}
	}
	if sources == nil {
		sources = []readstate.Reference{}
	}
	// Feed ordinary JSON primitives to CBOR; structs with MarshalJSON do not use
	// their JSON shape when encoded directly by the CBOR library.
	operationValues := make([]any, 0, len(operations))
	for _, op := range operations {
		raw, _ := json.Marshal(op)
		var value map[string]any
		_ = json.Unmarshal(raw, &value)
		value["sequence"] = op.Sequence
		operationValues = append(operationValues, value)
	}
	scope := map[string]any{"viewerDid": r.scope.ViewerDID, "spaceUri": r.scope.SpaceURI}
	refs := []any{}
	if len(operations) > 0 {
		ref := r.put(t, readstate.SpaceJournalShardCollection, "baseline-0", map[string]any{"$type": readstate.SpaceJournalShardCollection, "version": 1, "scope": scope, "ownerKey": "baseline", "index": 0, "kind": "baseline", "operations": operationValues})
		refs = append(refs, map[string]any{"uri": ref.URI, "cid": ref.CID})
	}
	hash, err := readstate.SpaceJournalBaselineHash(readstate.SpaceJournalBaseline{Operations: operations, LastSequence: lastSequence, Sources: sources})
	if err != nil {
		t.Fatal(err)
	}
	sourceValues := []any{}
	for _, ref := range sources {
		sourceValues = append(sourceValues, map[string]any{"uri": ref.URI, "cid": ref.CID})
	}
	r.put(t, readstate.SpaceJournalCollection, "baseline", map[string]any{"$type": readstate.SpaceJournalCollection, "version": 1, "scope": scope, "kind": "baseline", "payloadHash": hash, "shards": refs, "itemCount": len(operations), "lastSequence": lastSequence, "sources": sourceValues})
}
func (r *spaceReadStateTestRepository) unread(t *testing.T, subject, actedAt string) string {
	t.Helper()
	key, err := readstate.SpaceJournalActionKey(r.scope, "unread")
	if err != nil {
		t.Fatal(err)
	}
	scope := map[string]any{"viewerDid": r.scope.ViewerDID, "spaceUri": r.scope.SpaceURI}
	intent := map[string]any{"actionId": "unread", "state": "unread", "selection": "exact", "subjectUris": []string{subject}, "actedAt": actedAt}
	sum := sha256.Sum256(spaceReadStateTestCBOR(t, []any{"app.thesocialwire.read-state/original-intent/v2", intent}))
	ref := r.put(t, readstate.SpaceJournalShardCollection, key+"-0", map[string]any{"$type": readstate.SpaceJournalShardCollection, "version": 1, "scope": scope, "ownerKey": key, "index": 0, "kind": "action", "parts": []any{intent}})
	r.put(t, readstate.SpaceJournalCollection, key, map[string]any{"$type": readstate.SpaceJournalCollection, "version": 1, "scope": scope, "kind": "action", "actionId": "unread", "order": map[string]any{"lamport": 1, "deviceId": "00000000-0000-0000-0000-000000000001", "counter": 1}, "payloadHash": hex.EncodeToString(sum[:]), "shards": []any{map[string]any{"uri": ref.URI, "cid": ref.CID}}, "itemCount": 1})
	return key
}
func spaceReadStateTestRequest() *http.Request {
	request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"delegationToken":"authorized-space-token"}`))
	request.Header.Set("Content-Type", "application/json")
	return request.WithContext(reqctx.WithAuth(request.Context(), &reqctx.Auth{DID: testViewer}))
}
func spaceReadStateTestFactory(t *testing.T, repository *spaceReadStateTestRepository) spaceReaderFactory {
	return func(_ context.Context, viewer, token string) (readstate.SpaceJournalRepository, error) {
		t.Helper()
		if viewer != testViewer || token != "authorized-space-token" {
			return nil, errors.New("invalid authorization")
		}
		return repository, nil
	}
}
func TestSpaceReadStateFreezeActivationAndRestart(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	ctx := context.Background()
	at := time.Now().UTC().Truncate(time.Microsecond)
	if err := changeReadMark(ctx, db, testViewer, ids[2], at, true); err != nil {
		t.Fatal(err)
	}
	repository := newSpaceReadStateTestRepository()
	operation := readstate.NewExactOperation("legacy", 1, readstate.StateRead, thinstore.CursorTimestamp(at), []string{ids[2]}, nil)
	repository.baseline(t, []readstate.Operation{operation}, 1, nil)
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	response := httptest.NewRecorder()
	if err := s.beginSpaceReadState(response, spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	if err := changeReadMark(ctx, db, testViewer, ids[2], at, false); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("legacy mutation after freeze: %v", err)
	}
	// Sidebar maintenance may advance the export revision even though legacy marks are fenced.
	if _, err := db.Writer().Exec(`UPDATE appview_pds_read_state_authority SET legacy_revision=legacy_revision+1 WHERE viewer_did=?`, testViewer); err != nil {
		t.Fatal(err)
	}
	if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatalf("resume freeze: %v", err)
	}
	response = httptest.NewRecorder()
	if err := s.confirmSpaceReadState(response, spaceReadStateTestRequest()); err != nil {
		t.Fatalf("activation: %v", err)
	}
	if response.Code != 200 || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("response %d %s", response.Code, response.Body.String())
	}
	status, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil {
		t.Fatal(err)
	}
	if status.Authority != readstate.AuthorityPDS || status.Storage != "space" || status.SpaceURI != repository.scope.SpaceURI || status.Manifest != nil || !status.ProjectionReady {
		t.Fatalf("activation status %+v", status)
	}
	// A fresh service reads private location metadata, never decoding it as a
	// public manifest or requiring a retained delegation token.
	restarted := service{db: db}
	response = httptest.NewRecorder()
	if err := restarted.readStateStatus(response, spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(response.Body.String(), `"storage":"space"`) || strings.Contains(response.Body.String(), `"manifest":`) {
		t.Fatalf("restart status %s", response.Body.String())
	}
	projection, err := readstate.NewProjection(nil, 0, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.activateGeneration(ctx, testViewer, "old-public-cid", readstate.NewManifestV1("public", 0, nil, nil), projection, nil); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("public authority restored: %v", err)
	}
}
func TestSpaceReadStateKnownCommitsCannotDisappear(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	repository := newSpaceReadStateTestRepository()
	repository.baseline(t, nil, 0, nil)
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	key := repository.unread(t, "at://article/a", "2026-12-04T10:00:00Z")
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatalf("append confirmation: %v", err)
	}
	// Confirming a complete, unchanged PDS journal should not rebuild rows,
	// invalidate the sidebar, or dirty the unread counters.
	if _, err := db.Writer().Exec(`CREATE TRIGGER reject_redundant_install BEFORE UPDATE ON appview_pds_projection_write
		BEGIN SELECT RAISE(ABORT,'redundant projection install'); END`); err != nil {
		t.Fatal(err)
	}
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatalf("unchanged journal: %v", err)
	}
	before, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil {
		t.Fatal(err)
	}
	delete(repository.records, readstate.SpaceJournalCollection+"/"+key)
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("incomplete scan rolled back state: %v", err)
	}
	after, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil {
		t.Fatal(err)
	}
	if before.ManifestCID == nil || after.ManifestCID == nil || *before.ManifestCID != *after.ManifestCID || !after.ProjectionReady {
		t.Fatalf("invalid scan changed installed state %+v %+v", before, after)
	}
}
func TestSpaceReadStateRejectsLegacyParityMismatch(t *testing.T) {
	db := testReaderDB(t)
	ids := seedItems(t, db)
	ctx := context.Background()
	at := time.Now().UTC().Truncate(time.Microsecond)
	if err := changeReadMark(ctx, db, testViewer, ids[0], at, true); err != nil {
		t.Fatal(err)
	}
	repository := newSpaceReadStateTestRepository()
	repository.baseline(t, nil, 0, nil)
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("read history lost: %v", err)
	}
	status, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil || status.Authority != readstate.AuthorityAppView {
		t.Fatalf("failed parity activated %+v %v", status, err)
	}
	var frozen int
	if err := db.Reader().QueryRowContext(ctx, "SELECT COUNT(*) FROM appview_space_read_state_migration WHERE viewer_did=?", testViewer).Scan(&frozen); err != nil || frozen != 1 {
		t.Fatalf("migration snapshot not retained %d %v", frozen, err)
	}
}

func TestSpaceReadStatePublicPDSMigrationRequiresFrozenSourceReference(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	repository := newSpaceReadStateTestRepository()
	source := map[string]any{"$type": readstate.ManifestCollection, "version": 1, "generation": "legacy", "lastSequence": 0}
	sourceCID := spaceReadStateTestCID(t, source)
	sourceURI := "at://" + testViewer + "/" + readstate.ManifestCollection + "/self"
	projection, err := readstate.NewProjection(nil, 0, readstate.ProjectionSource{})
	if err != nil {
		t.Fatal(err)
	}
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	revision := int64(0)
	if _, err = s.activateGeneration(ctx, testViewer, sourceCID, readstate.NewManifestV1("legacy", 0, nil, nil), projection, &revision); err != nil {
		t.Fatal(err)
	}
	marker := map[string]any{"$type": readstate.ManifestCollection, "version": 3, "spaceUri": repository.scope.SpaceURI, "source": map[string]any{"uri": sourceURI, "cid": sourceCID, "value": source}}
	payload, err := json.Marshal(map[string]any{"uri": sourceURI, "cid": spaceReadStateTestCID(t, marker), "value": marker})
	if err != nil {
		t.Fatal(err)
	}
	s.generationFetcher = readstate.NewLiveRecordFetcher(staticRecordGetter{payload: payload})
	repository.baseline(t, nil, 0, nil)
	if err = s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("unbound public baseline accepted: %v", err)
	}
	repository.baseline(t, nil, 0, []readstate.Reference{{URI: sourceURI, CID: sourceCID}})
	if err = s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatalf("verified frozen source activation: %v", err)
	}
	status, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil || status.Storage != "space" || status.Manifest != nil {
		t.Fatalf("private status %+v %v", status, err)
	}
}

func TestSpaceReadStateRestoresLostProjectionThroughReadinessGate(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	repository := newSpaceReadStateTestRepository()
	repository.baseline(t, nil, 0, nil)
	s := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	if err := s.beginSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	repository.unread(t, "at://article/restored", "2026-12-04T10:00:00Z")
	if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().ExecContext(ctx, "DELETE FROM appview_pds_read_state_exact WHERE viewer_did=?", testViewer); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer().ExecContext(ctx, "UPDATE appview_pds_read_state_authority SET projection_ready=0 WHERE viewer_did=?", testViewer); err != nil {
		t.Fatal(err)
	}
	restarted := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	request := spaceReadStateTestRequest()
	request.URL.Path = "/xrpc/app.thesocialwire.appview.confirmSpaceReadState"
	if err := restarted.requireReadState(restarted.confirmSpaceReadState)(httptest.NewRecorder(), request); err != nil {
		t.Fatalf("private repair blocked: %v", err)
	}
	var state bool
	if err := db.Reader().QueryRowContext(ctx, "SELECT is_read FROM appview_pds_read_state_exact WHERE viewer_did=? AND subject_uri=?", testViewer, "at://article/restored").Scan(&state); err != nil || state {
		t.Fatalf("private unread action not reconstructed: %v %v", state, err)
	}
	status, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil || status.Storage != "space" || !status.ProjectionReady {
		t.Fatalf("private repair status %+v %v", status, err)
	}
}

func TestSpaceReadStateRestoresCanonicalJournalAfterSQLAuthorityLoss(t *testing.T) {
	db := testReaderDB(t)
	ctx := context.Background()
	repository := newSpaceReadStateTestRepository()
	operation := readstate.NewExactOperation("old-private-read", 4, readstate.StateRead, "2026-12-04T10:00:00Z", []string{"at://article/read"}, nil)
	// Its public source need not remain reachable after private cleanup.
	repository.baseline(t, []readstate.Operation{operation}, 4, []readstate.Reference{{URI: "at://" + testViewer + "/" + readstate.ManifestCollection + "/self", CID: "retired-public-source"}})
	repository.unread(t, "at://article/unread", "2026-12-04T11:00:00Z")
	restored := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	if err := restored.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
		t.Fatalf("canonical private recovery failed: %v", err)
	}
	status, err := pdsStatus(ctx, db.Reader(), testViewer)
	if err != nil || status.Authority != readstate.AuthorityPDS || status.Storage != "space" || !status.ProjectionReady {
		t.Fatalf("restored status %+v %v", status, err)
	}
	var reads, unreads int
	if err := db.Reader().QueryRowContext(ctx, "SELECT SUM(is_read),SUM(NOT is_read) FROM appview_pds_read_state_exact WHERE viewer_did=?", testViewer).Scan(&reads, &unreads); err != nil || reads != 1 || unreads != 1 {
		t.Fatalf("restored exact state %d %d %v", reads, unreads, err)
	}
	// A retained local authority row must never be treated as a lost projection.
	other := testReaderDB(t)
	if _, err := other.Writer().ExecContext(ctx, "INSERT INTO appview_pds_read_state_authority(viewer_did) VALUES(?)", testViewer); err != nil {
		t.Fatal(err)
	}
	existing := service{db: other, spaceReader: spaceReadStateTestFactory(t, repository)}
	if err := existing.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); httpx.StatusOf(err) != http.StatusConflict {
		t.Fatalf("existing authority silently replaced: %v", err)
	}
}

type interleavedSpaceRepository struct {
	*spaceReadStateTestRepository
	list func(context.Context, string, string) (readstate.SpaceJournalPage, error)
}

func (r interleavedSpaceRepository) ListRecords(ctx context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
	return r.list(ctx, collection, cursor)
}

func TestConcurrentSpaceConfirmationUsesPDSJournal(t *testing.T) {
	for _, stale := range []bool{false, true} {
		name := "scan includes concurrent append"
		if stale {
			name = "scan predates concurrent append"
		}
		t.Run(name, func(t *testing.T) {
			db := testReaderDB(t)
			repo := newSpaceReadStateTestRepository()
			repo.baseline(t, nil, 0, nil)
			other := service{db: db, spaceReader: spaceReadStateTestFactory(t, repo)}
			confirm := func(s *service) {
				t.Helper()
				if err := s.confirmSpaceReadState(httptest.NewRecorder(), spaceReadStateTestRequest()); err != nil {
					t.Fatal(err)
				}
			}
			confirm(&other)
			scans := 0
			reader := interleavedSpaceRepository{repo, func(ctx context.Context, collection, cursor string) (readstate.SpaceJournalPage, error) {
				scans++
				if scans == 1 {
					old, err := repo.ListRecords(ctx, collection, cursor)
					if err != nil {
						return old, err
					}
					repo.unread(t, "at://article/a", "2026-12-04T10:00:00Z")
					confirm(&other)
					if stale {
						return old, nil
					}
				}
				return repo.ListRecords(ctx, collection, cursor)
			}}
			first := service{db: db, spaceReader: func(context.Context, string, string) (readstate.SpaceJournalRepository, error) { return reader, nil }}
			confirm(&first)
			want := 1
			if stale {
				want = 2
			}
			if scans != want {
				t.Fatalf("performed %d scans, expected %d", scans, want)
			}
		})
	}
}

func TestHistoricalSpaceMarksSurviveJournalRebuildWithoutOverridingUnread(t *testing.T) {
	db := testReaderDB(t)
	repository := newSpaceReadStateTestRepository()
	repository.baseline(t, nil, 0, nil)
	service := service{db: db, spaceReader: spaceReadStateTestFactory(t, repository)}
	confirm := func(importMarks bool) error {
		request := spaceReadStateTestRequest()
		if importMarks {
			request.Body = io.NopCloser(strings.NewReader(`{"delegationToken":"authorized-space-token","importLegacyEntryMarks":true}`))
		}
		return service.confirmSpaceReadState(httptest.NewRecorder(), request)
	}
	const subject = "at://did:web:author.test/site.standard.document/old"
	put := func(collection, key, subject, at string) {
		value := map[string]any{"$type": collection, "subjectUri": subject, "readAt": at}
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		repository.records[collection+"/"+key] = readstate.FetchedRecord{URI: repository.scope.SpaceURI + "/" + testViewer + "/" + collection + "/" + key, CID: spaceReadStateTestCID(t, value), JSON: raw}
	}
	const current = "app.thesocialwire.entryReadState"
	const legacy = "com.thesocialwire.entryReadState"
	put(current, "late", subject, "2024-02-01T10:00:00Z")
	if err := confirm(false); err != nil {
		t.Fatal(err)
	}
	var readAt string
	status := func(subject string) bool {
		t.Helper()
		var read bool
		if err := db.Reader().QueryRow("SELECT EXISTS(SELECT 1 FROM read_marks WHERE viewer_did=? AND subject_uri=?)", testViewer, subject).Scan(&read); err != nil {
			t.Fatal(err)
		}
		return read
	}
	const second = "at://did:web:author.test/site.standard.document/other"
	put(legacy, "earlier", subject, "2024-01-01T12:00:00+02:00")
	put(legacy, "second", second, "2024-02-01T10:00:00Z")
	if err := confirm(true); err != nil {
		t.Fatal(err)
	}
	if err := db.Reader().QueryRow("SELECT acted_at FROM appview_pds_read_state_exact WHERE viewer_did=? AND subject_uri=? AND sequence=0", testViewer, subject).Scan(&readAt); err != nil || readAt != "2024-01-01T10:00:00.000000000Z" || !status(subject) || !status(second) {
		t.Fatalf("readAt %s err %v", readAt, err)
	}
	repository.unread(t, subject, "2024-03-01T10:00:00Z")
	if err := confirm(false); err != nil {
		t.Fatal(err)
	}
	if status(subject) || !status(second) {
		t.Fatal("journal update lost a historical read or overrode the later unread")
	}
	if err := confirm(true); err != nil || status(subject) {
		t.Fatalf("reimport overrode an explicit unread: %v", err)
	}
	entry := repository.records[legacy+"/earlier"]
	entry.CID = "invalid"
	repository.records[legacy+"/earlier"] = entry
	if err := confirm(true); httpx.StatusOf(err) != http.StatusConflict || !status(second) {
		t.Fatalf("corrupt import changed the projection: %v", err)
	}
	if err := confirm(false); err != nil {
		t.Fatalf("normal confirmation scanned historical records again: %v", err)
	}
}
