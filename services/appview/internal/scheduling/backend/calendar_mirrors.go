package backend

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"maps"
	"mime"
	"net/http"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/oauthclient"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
)

type calendarShareResult struct {
	ScheduleURI    string `json:"scheduleUri"`
	OperatorDID    string `json:"operatorDid"`
	MirrorEventURI string `json:"mirrorEventUri"`
	MirrorEventCID string `json:"mirrorEventCid,omitempty"`
	SharingStatus  string `json:"sharingStatus"`
}

func mirrorKey(scheduleURI string) string {
	sum := sha256.Sum256([]byte(scheduleURI))
	value := binary.BigEndian.Uint64(sum[:8]) & ((1 << 63) - 1)
	const alphabet = "234567abcdefghijklmnopqrstuvwxyz"
	var encoded [13]byte
	for i := len(encoded) - 1; i >= 0; i-- {
		encoded[i] = alphabet[value&31]
		value >>= 5
	}
	return string(encoded[:])
}
func sourceSchedule(raw string) (atproto.ATURI, error) {
	value, ok := atproto.ParseRecordURI(raw)
	if !ok || value.Collection != scheduling.ScheduleCollection || !validAccountDID(value.Repo) || !scheduling.ValidRecordKey(value.RKey) || atproto.BuildRecordURI(value.Repo, value.Collection, value.RKey) != raw {
		return atproto.ATURI{}, httpx.Named(http.StatusBadRequest, "InvalidRequest", "A canonical schedule URI is required")
	}
	return value, nil
}

// Sharing copies public event data into the authenticated operator's own repo.
// It grants no authority over the source account and creates no publishing job.
func (s *Service) shareCalendar(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	w.Header().Set("Cache-Control", "private, no-store")
	if _, err := schedulingQuery(r); err != nil {
		return err
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return httpx.Named(http.StatusUnsupportedMediaType, "InvalidRequest", "Expected a JSON body")
	}
	operator, err := actor(ctx, nil)
	if err != nil {
		return err
	}
	var input struct {
		ScheduleURI        string `json:"scheduleUri"`
		CalendarShareProof string `json:"calendarShareProof,omitempty"`
	}
	if err := httpx.DecodeJSON(r, &input, 2048); err != nil {
		return err
	}
	source, err := sourceSchedule(input.ScheduleURI)
	if err != nil {
		return err
	}
	if source.Repo != operator && !hmac.Equal([]byte(input.CalendarShareProof), []byte(s.calendarShareProof(input.ScheduleURI))) {
		return httpx.Named(http.StatusForbidden, "ScheduleShareNotAuthorized", "Open the schedule as its owner before sharing it.")
	}
	if _, err := s.connected(ctx, operator); err != nil {
		return err
	}
	if _, err := s.connected(ctx, source.Repo); err != nil {
		return err
	}
	_, sourceEvent, err := s.calendarMirrorSource(ctx, input.ScheduleURI)
	if err != nil {
		return safeScheduleError(err)
	}
	if source.Repo == operator {
		return httpx.OK(w, calendarShareResult{ScheduleURI: input.ScheduleURI, OperatorDID: operator, MirrorEventURI: sourceEvent.URI, MirrorEventCID: sourceEvent.CID, SharingStatus: "shared"})
	}
	stamp := scheduling.ScheduleTimestamp(time.Now())
	if err := s.store.BindCalendarMirror(ctx, operator, input.ScheduleURI, stamp); err != nil {
		return err
	}
	result := calendarShareResult{ScheduleURI: input.ScheduleURI, OperatorDID: operator, MirrorEventURI: atproto.BuildRecordURI(operator, scheduling.CalendarCollection, mirrorKey(input.ScheduleURI)), SharingStatus: "pending"}
	cid, err := s.syncCalendarMirror(ctx, scheduledata.CalendarMirror{OperatorDID: operator, ScheduleURI: input.ScheduleURI})
	if err != nil {
		return httpx.JSON(w, http.StatusAccepted, result)
	}
	result.MirrorEventCID = cid
	result.SharingStatus = "shared"
	return httpx.OK(w, result)
}

// Retirement requires an explicit XRPC record error. A bare HTTP 404 may
// describe an unavailable route or proxy and is never deletion evidence.
func (p pds) getCalendarSource(ctx context.Context, did, collection, key string) (*storedRecord, error) {
	p.isNotFound = func(err error) bool {
		var response *oauthclient.XRPCError
		return errors.As(err, &response) && response.Code == "RecordNotFound"
	}
	return p.get(ctx, did, collection, key)
}

// Only a trusted PDS RecordNotFound may retire a previously verified mirror.
var errCalendarSourceDeleted = errors.New("authoritative calendar source was deleted")

func (s *Service) calendarMirrorSource(ctx context.Context, raw string) (*storedRecord, *storedRecord, error) {
	source, err := sourceSchedule(raw)
	if err != nil {
		return nil, nil, err
	}
	job, err := s.store.ScheduleJob(ctx, source.Repo, source.RKey)
	if err != nil {
		return nil, nil, err
	}
	missing := httpx.Named(http.StatusNotFound, "ScheduleNotFound", "Schedule not found")
	if job == nil {
		return nil, nil, missing
	}
	schedule, err := s.pds.getCalendarSource(ctx, source.Repo, scheduling.ScheduleCollection, source.RKey)
	if err != nil {
		return nil, nil, err
	}
	if schedule == nil {
		return nil, nil, fmt.Errorf("%w: %w", errCalendarSourceDeleted, missing)
	}
	invalid := httpx.Named(http.StatusConflict, "InvalidCalendarEvent", "The authoritative calendar event could not be verified")
	canonicalURI := atproto.BuildRecordURI(source.Repo, scheduling.CalendarCollection, source.RKey)
	if schedule.Value.Text("$type") != scheduling.ScheduleCollection || schedule.Value.Collection() != job.RecordType || schedule.Value.Text("calendarEventUri") != canonicalURI {
		return nil, nil, invalid
	}
	event, err := s.pds.getCalendarSource(ctx, source.Repo, scheduling.CalendarCollection, source.RKey)
	if err != nil {
		return nil, nil, err
	}
	if event == nil {
		return nil, nil, fmt.Errorf("%w: %w", errCalendarSourceDeleted, invalid)
	}
	if event.URI != canonicalURI || event.Value.Text("$type") != scheduling.CalendarCollection || !containsScheduleURI(event.Value, raw) {
		return nil, nil, invalid
	}
	start, err := time.Parse(time.RFC3339Nano, event.Value.Text("startsAt"))
	if err != nil {
		return nil, nil, invalid
	}
	end, err := time.Parse(time.RFC3339Nano, event.Value.Text("endsAt"))
	if err != nil || end.Before(start) || event.Value.Text("name") == "" {
		return nil, nil, invalid
	}
	switch event.Value.Text("status") {
	case scheduling.CalendarCollection + "#scheduled", scheduling.CalendarCollection + "#rescheduled", scheduling.CalendarCollection + "#planned", scheduling.CalendarCollection + "#cancelled":
	default:
		return nil, nil, invalid
	}
	return schedule, event, nil
}

func (s *Service) syncCalendarMirror(ctx context.Context, binding scheduledata.CalendarMirror) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	owner := randomToken()
	now := time.Now()
	leaseActor := binding.OperatorDID
	held, err := s.store.ClaimActorLease(ctx, "calendar-mirror", leaseActor, owner, now.UnixMicro(), now.Add(time.Minute).UnixMicro(), 0)
	if err != nil {
		return "", err
	}
	if !held {
		return "", errors.New("calendar mirror synchronization is already running")
	}
	defer func() {
		release, cancel := context.WithTimeout(context.WithoutCancel(ctx), 500*time.Millisecond)
		defer cancel()
		_ = s.store.ReleaseActorLease(release, "calendar-mirror", leaseActor, owner)
	}()
	var cid string
	defer func() {
		next := time.Now().Add(time.Minute)
		if cid != "" {
			next = time.Now().Add(5 * time.Minute)
		}
		save, cancel := context.WithTimeout(context.WithoutCancel(ctx), 500*time.Millisecond)
		defer cancel()
		_ = s.store.CompleteCalendarMirror(save, binding.OperatorDID, binding.ScheduleURI, scheduling.ScheduleTimestamp(next), cid)
	}()
	source, event, err := s.calendarMirrorSource(ctx, binding.ScheduleURI)
	if errors.Is(err, errCalendarSourceDeleted) {
		cid, err = s.cancelDeletedCalendarMirror(ctx, binding, owner)
		return cid, err
	}
	if err != nil {
		return "", err
	}
	key := mirrorKey(binding.ScheduleURI)
	existing, err := s.pds.get(ctx, binding.OperatorDID, scheduling.CalendarCollection, key)
	if err != nil {
		return "", err
	}
	if existing != nil && (existing.Value.Text("$type") != scheduling.CalendarCollection || !containsScheduleURI(existing.Value, binding.ScheduleURI) || !containsScheduleURI(existing.Value, event.URI)) {
		return "", errors.New("the mirror record key is occupied by another event")
	}
	value := maps.Clone(event.Value)
	// Both events identify exactly one schedule; the source URI is attribution,
	// never a replacement for that schedule's authoritative calendar pointer.
	value["uris"] = append(append([]any{}, event.Value.Array("uris")...), map[string]any{"uri": event.URI, "name": "Authoritative calendar event"})
	if existing != nil && equalJSON(existing.Value, value) {
		cid = existing.CID
		return cid, nil
	}
	latest, latestEvent, err := s.calendarMirrorSource(ctx, binding.ScheduleURI)
	if err != nil {
		return "", err
	}
	if latest.CID != source.CID || latestEvent.CID != event.CID {
		return "", errors.New("source calendar changed during sharing")
	}
	if err := s.store.CheckActorLease(ctx, "calendar-mirror", leaseActor, owner, time.Now().UnixMicro()); err != nil {
		return "", err
	}
	created, err := s.pds.write(ctx, binding.OperatorDID, scheduling.CalendarCollection, key, value, existing)
	if err != nil {
		return "", err
	}
	cid = created.CID
	return cid, nil
}

// Preserve the historical hold rather than deleting it. The exact source links,
// operator lease and PDS CAS fence keep unrelated target events untouched.
func (s *Service) cancelDeletedCalendarMirror(ctx context.Context, binding scheduledata.CalendarMirror, owner string) (string, error) {
	source, err := sourceSchedule(binding.ScheduleURI)
	if err != nil {
		return "", err
	}
	canonicalURI := atproto.BuildRecordURI(source.Repo, scheduling.CalendarCollection, source.RKey)
	existing, err := s.pds.get(ctx, binding.OperatorDID, scheduling.CalendarCollection, mirrorKey(binding.ScheduleURI))
	if err != nil {
		return "", err
	}
	if existing == nil {
		return "", errCalendarSourceDeleted
	}
	if existing.Value.Text("$type") != scheduling.CalendarCollection || !containsScheduleURI(existing.Value, binding.ScheduleURI) || !containsScheduleURI(existing.Value, canonicalURI) {
		return "", errors.New("the mirror record key is occupied by another event")
	}
	// A restoration or a transient error during this second read must not cancel.
	if _, _, err := s.calendarMirrorSource(ctx, binding.ScheduleURI); !errors.Is(err, errCalendarSourceDeleted) {
		if err != nil {
			return "", err
		}
		return "", errors.New("source calendar was restored during sharing")
	}
	if err := s.store.CheckActorLease(ctx, "calendar-mirror", binding.OperatorDID, owner, time.Now().UnixMicro()); err != nil {
		return "", err
	}
	if existing.Value.Text("status") == scheduling.CalendarCollection+"#cancelled" {
		return existing.CID, nil
	}
	value := maps.Clone(existing.Value)
	value["status"] = scheduling.CalendarCollection + "#cancelled"
	created, err := s.pds.write(ctx, binding.OperatorDID, scheduling.CalendarCollection, mirrorKey(binding.ScheduleURI), value, existing)
	if err != nil {
		return "", err
	}
	return created.CID, nil
}

func (s *Service) retryCalendarMirrors(ctx context.Context) {
	bindings, err := s.store.CalendarMirrorsDue(ctx, scheduling.ScheduleTimestamp(time.Now()), 10)
	if err != nil {
		if s.logger != nil {
			s.logger.Warn("Calendar mirror retry unavailable", "error", err)
		}
		return
	}
	for _, binding := range bindings {
		if ctx.Err() != nil {
			return
		}
		if _, err := s.syncCalendarMirror(ctx, binding); err != nil && s.logger != nil {
			s.logger.Warn("Calendar sharing remains pending", "error", err)
		}
	}
}
func (s *Service) calendarScheduleChanged(ctx context.Context, did, key string) {
	// A missed wakeup is still repaired by periodic source polling. Neither a
	// projection database failure nor a remote mirror write can reject the edit.
	scheduleURI := atproto.BuildRecordURI(did, scheduling.ScheduleCollection, key)
	_ = s.store.WakeCalendarMirrors(ctx, scheduleURI, scheduling.ScheduleTimestamp(time.Now()))
	// Reserve at most another second for durable retry and lease cleanup.
	mirrorCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	bindings, err := s.store.CalendarMirrorsForSchedule(mirrorCtx, scheduleURI, 10)
	if err != nil {
		return
	}
	for _, binding := range bindings {
		if mirrorCtx.Err() != nil {
			return
		}
		_, _ = s.syncCalendarMirror(mirrorCtx, binding)
	}
}
