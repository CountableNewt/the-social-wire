package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/repo"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
)

const scheduleRevision = "app.thesocialwire.scheduleRevision"
const personalScheduleSpace = "app.thesocialwire.personal"

type privateScheduleStore struct{ public pds }
type spaceScheduleRecord struct {
	storedRecord
	Collection string `json:"collection"`
	Key        string `json:"rkey"`
}

func spaceURI(did string) string { return "at:space/" + did + "/" + personalScheduleSpace + "/self" }
func scheduleConflict() error {
	return httpx.Named(http.StatusConflict, "ScheduleChanged", "The schedule changed during verification. Retry to verify it again.")
}
func rpcErrorIs(err error, code string) bool {
	var rpc *oauthclient.XRPCError
	return errors.As(err, &rpc) && rpc.Code == code
}
func (s *privateScheduleStore) ensure(ctx context.Context, did string) error {
	u := spaceURI(did)
	read := func() error {
		var result struct {
			Space  string
			Policy scheduling.Record
		}
		if err := s.public.query(ctx, did, "com.atproto.space.getSpace", url.Values{"space": {u}}, &result); err != nil {
			return err
		}
		if result.Space != u || result.Policy.Text("$type") != "com.atproto.personalspace.policy" {
			return errors.New("invalid personal Space policy")
		}
		return nil
	}
	err := read()
	var rpc *oauthclient.XRPCError
	if errors.As(err, &rpc) && rpc.Code == "MethodNotImplemented" && (rpc.Status == 400 || rpc.Status == 404 || rpc.Status == 501) {
		return httpx.Named(http.StatusConflict, "PersonalSpaceUnsupported", "This account's PDS does not support private scheduling Spaces.")
	}
	if !rpcErrorIs(err, "SpaceNotFound") {
		return err
	}
	body, _ := json.Marshal(map[string]any{"spaceType": personalScheduleSpace, "skey": "self", "policy": scheduling.Record{"$type": "com.atproto.personalspace.policy"}})
	if _, err = s.public.rpc(ctx, did, http.MethodPost, "com.atproto.space.createSpace", nil, body); err != nil && !rpcErrorIs(err, "SpaceAlreadyExists") {
		return err
	}
	return read()
}
func validateSpaceRecord(did, c, k string, v storedRecord) error {
	raw, err := json.Marshal(v.Value)
	if err != nil {
		return err
	}
	if v.URI != spaceURI(did)+"/"+did+"/"+c+"/"+k || !scheduling.ValidRecordKey(k) || v.Value.Text("$type") != c || repo.VerifyPublicRecordCID(raw, v.CID) != nil {
		return errors.New("private scheduling record failed verification")
	}
	return nil
}
func (s *privateScheduleStore) read(ctx context.Context, did, c, k string) (*storedRecord, error) {
	var v storedRecord
	err := s.public.query(ctx, did, "com.atproto.space.getRecord", url.Values{"space": {spaceURI(did)}, "repo": {did}, "collection": {c}, "rkey": {k}}, &v)
	if rpcErrorIs(err, "RecordNotFound") || rpcErrorIs(err, "RepoNotFound") {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = validateSpaceRecord(did, c, k, v); err != nil {
		return nil, err
	}
	return &v, nil
}
func (s *privateScheduleStore) list(ctx context.Context, did, c string) (map[string]storedRecord, error) {
	out := map[string]storedRecord{}
	cursors := map[string]bool{}
	q := url.Values{"space": {spaceURI(did)}, "repo": {did}, "collection": {c}, "limit": {strconv.Itoa(schedulePageLimit)}}
	for range schedulePageCountLimit {
		var page struct {
			Records []spaceScheduleRecord
			Cursor  string
		}
		if err := s.public.query(ctx, did, "com.atproto.space.listRecords", q, &page); err != nil {
			if q.Get("cursor") == "" && rpcErrorIs(err, "RepoNotFound") {
				return out, nil
			}
			return nil, err
		}
		if page.Records == nil || len(page.Records) > schedulePageLimit {
			return nil, errors.New("invalid private schedule page")
		}
		for _, row := range page.Records {
			expected := spaceURI(did) + "/" + did + "/" + c + "/" + row.Key
			if row.Collection != c || row.URI != "" && row.URI != expected {
				return nil, errors.New("unexpected private scheduling collection")
			}
			row.URI = expected
			if err := validateSpaceRecord(did, c, row.Key, row.storedRecord); err != nil {
				return nil, err
			}
			if _, exists := out[row.Key]; exists {
				return nil, errors.New("duplicate private scheduling record")
			}
			out[row.Key] = row.storedRecord
		}
		if page.Cursor == "" {
			return out, nil
		}
		if len(page.Cursor) > 2048 || cursors[page.Cursor] {
			break
		}
		cursors[page.Cursor] = true
		q.Set("cursor", page.Cursor)
	}
	return nil, errors.New("private schedule pagination did not finish")
}
func revisionValue(collection, key, previous string, value scheduling.Record) scheduling.Record {
	return scheduling.Record{"$type": scheduleRevision, "collection": collection, "rkey": key, "previousCid": previous, "value": value}
}
func (s *privateScheduleStore) create(ctx context.Context, did, c, k string, v scheduling.Record, recoverExisting bool) (*storedRecord, error) {
	// Bound both a new root and its successor envelope before accepting content.
	// This also keeps oversized legacy records public until they can be resolved.
	bounded := v
	if c != scheduleRevision {
		bounded = revisionValue(c, k, repo.HashCID(nil).String(), v)
	}
	encoded, err := json.Marshal(bounded)
	if err != nil {
		return nil, err
	}
	if len(encoded) > 1<<20 {
		return nil, httpx.Named(http.StatusRequestEntityTooLarge, "ScheduleTooLarge", "This schedule exceeds the private record size limit. Shorten its content and retry.")
	}
	body, err := json.Marshal(map[string]any{"space": spaceURI(did), "repo": did, "collection": c, "rkey": k, "record": v})
	if err != nil {
		return nil, err
	}
	raw, callErr := s.public.rpc(ctx, did, http.MethodPost, "com.atproto.space.createRecord", nil, body)
	if callErr != nil && (!recoverExisting || !rpcErrorIs(callErr, "RecordAlreadyExists")) {
		if rpcErrorIs(callErr, "RecordAlreadyExists") {
			return nil, scheduleConflict()
		}
		return nil, callErr
	}
	if callErr == nil {
		var ref recordRef
		if json.Unmarshal(raw, &ref) != nil || validateSpaceRecord(did, c, k, storedRecord{recordRef: ref, Value: v}) != nil {
			return nil, errors.New("invalid private scheduling write receipt")
		}
	}
	saved, err := s.read(ctx, did, c, k)
	if err != nil {
		return nil, err
	}
	if saved == nil {
		if callErr != nil {
			return nil, callErr
		}
		return nil, errors.New("private scheduling write was not confirmed")
	}
	if err := validateSpaceRecord(did, c, k, storedRecord{recordRef: saved.recordRef, Value: v}); err != nil {
		return nil, scheduleConflict()
	}
	return saved, nil
}

// The only writable successor of a verified record has a deterministic key.
// createRecord at that key gives competing workers the same CAS boundary as
// the legacy public repository, without relying on unsupported Space swaps.
func revisionKey(c, k, cid string) string {
	sum := sha256.Sum256([]byte(c + "\n" + k + "\n" + cid))
	return hex.EncodeToString(sum[:])
}
func privateHead(did, c, k string, root storedRecord, read func(string) (*storedRecord, error)) (*storedRecord, error) {
	root.URI = atproto.BuildRecordURI(did, c, k)
	for range 10000 {
		next, err := read(revisionKey(c, k, root.CID))
		if err != nil {
			return nil, err
		}
		if next == nil {
			return &root, nil
		}
		val := scheduling.Record(next.Value.Object("value"))
		if next.Value.Text("collection") != c || next.Value.Text("rkey") != k || next.Value.Text("previousCid") != root.CID || val.Text("$type") != c {
			return nil, scheduleConflict()
		}
		root.Value = val
		root.CID = next.CID
	}
	return nil, errors.New("private schedule revision chain exceeded its verification bound")
}
func (s *privateScheduleStore) root(ctx context.Context, did, c, k string) (*storedRecord, error) {
	private, err := s.read(ctx, did, c, k)
	if err != nil {
		return nil, err
	}
	legacy, err := s.public.getPublic(ctx, did, c, k)
	if err != nil {
		return nil, err
	}
	if legacy == nil {
		return private, nil
	}
	if c == scheduling.CalendarCollection && managedCalendarSource(did, k, legacy.Value) == "" {
		return nil, scheduleConflict()
	}
	raw, err := json.Marshal(legacy.Value)
	if err != nil || repo.VerifyPublicRecordCID(raw, legacy.CID) != nil {
		return nil, scheduleConflict()
	}
	if private == nil {
		private, err = s.create(ctx, did, c, k, legacy.Value, true)
		if err != nil {
			return nil, err
		}
	}
	if private.CID != legacy.CID {
		return nil, scheduleConflict()
	}
	return private, nil
}
func (s *privateScheduleStore) get(ctx context.Context, did, c, k string) (*storedRecord, error) {
	if err := s.ensure(ctx, did); err != nil {
		return nil, err
	}
	root, err := s.root(ctx, did, c, k)
	if err != nil || root == nil {
		return root, err
	}
	return privateHead(did, c, k, *root, func(key string) (*storedRecord, error) { return s.read(ctx, did, scheduleRevision, key) })
}
func (s *privateScheduleStore) write(ctx context.Context, did, c, k string, value scheduling.Record, previous *storedRecord) (recordRef, error) {
	if err := s.ensure(ctx, did); err != nil {
		return recordRef{}, err
	}
	if value.Text("$type") != c {
		return recordRef{}, scheduleConflict()
	}
	collection, key, record := c, k, value
	if previous != nil {
		if previous.CID == "" || previous.URI != atproto.BuildRecordURI(did, c, k) {
			return recordRef{}, scheduleConflict()
		}
		collection, key, record = scheduleRevision, revisionKey(c, k, previous.CID), revisionValue(c, k, previous.CID, value)
	} else {
		root, err := s.root(ctx, did, c, k)
		if err != nil {
			return recordRef{}, err
		}
		if root != nil {
			return recordRef{}, scheduleConflict()
		}
	}
	saved, err := s.create(ctx, did, collection, key, record, false)
	if err != nil {
		return recordRef{}, err
	}
	return recordRef{URI: atproto.BuildRecordURI(did, c, k), CID: saved.CID}, nil
}
func (s *privateScheduleStore) schedules(ctx context.Context, did string) (map[string]storedRecord, error) {
	if err := s.ensure(ctx, did); err != nil {
		return nil, err
	}
	public, err := s.public.publicSchedules(ctx, did)
	if err != nil {
		return nil, err
	}
	roots, err := s.list(ctx, did, scheduling.ScheduleCollection)
	if err != nil {
		return nil, err
	}
	revisions, err := s.list(ctx, did, scheduleRevision)
	if err != nil {
		return nil, err
	}
	for k, root := range roots {
		if old, ok := public[k]; ok && old.CID != root.CID {
			return nil, scheduleConflict()
		}
		head, err := privateHead(did, scheduling.ScheduleCollection, k, root, func(key string) (*storedRecord, error) {
			if v, ok := revisions[key]; ok {
				return &v, nil
			}
			return nil, nil
		})
		if err != nil {
			return nil, err
		}
		public[k] = *head
	}
	return public, nil
}

func managedCalendarSource(did, key string, event scheduling.Record) string {
	if event.Text("$type") != scheduling.CalendarCollection {
		return ""
	}
	canonical := atproto.BuildRecordURI(did, scheduling.ScheduleCollection, key)
	if containsScheduleURI(event, canonical) {
		return canonical
	}
	for _, link := range event.Array("uris") {
		fields, _ := link.(map[string]any)
		uri, _ := fields["uri"].(string)
		source, err := sourceSchedule(uri)
		if err == nil && mirrorKey(uri) == key && containsScheduleURI(event, atproto.BuildRecordURI(source.Repo, scheduling.CalendarCollection, source.RKey)) {
			return uri
		}
	}
	return ""
}
