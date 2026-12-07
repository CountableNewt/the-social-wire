package backend

import (
	"context"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/scheduling/scheduledata"
)

type privateScheduleReport struct {
	Verified        bool `json:"verified"`
	Posts           int  `json:"privateScheduledPosts"`
	Articles        int  `json:"privateScheduledArticles"`
	PublicRemaining int  `json:"publicRemaining"`
}

func (s *Service) migratePrivate(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "private, no-store")
	if _, err := schedulingQuery(r); err != nil {
		return err
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		return httpx.Named(http.StatusUnsupportedMediaType, "InvalidRequest", "Expected a JSON body")
	}
	var input struct {
		AccountDID *string `json:"accountDid"`
	}
	if err = httpx.DecodeJSON(r, &input, 2048); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	did, err := actor(ctx, input.AccountDID)
	if err != nil {
		return err
	}
	if _, err = s.connected(ctx, did); err != nil {
		var authErr *httpx.Error
		if errors.As(err, &authErr) && authErr.Name == "AccountNeedsReauth" {
			jobs, queryErr := s.store.ListScheduleJobs(ctx, did)
			if queryErr != nil {
				return queryErr
			}
			if len(jobs) == 0 {
				return httpx.Named(http.StatusConflict, "SchedulingNotConnectedNoJobs", "The scheduler has no jobs for this account. Verify its PDS inventory directly.")
			}
		}
		return err
	}
	report, err := s.verifyPrivateSchedules(ctx, did)
	if err != nil {
		return safeScheduleError(err)
	}
	return httpx.OK(w, report)
}
func (s *Service) verifyPrivateSchedules(ctx context.Context, did string) (privateScheduleReport, error) {
	var report privateScheduleReport
	private := s.pds.private
	if private == nil {
		return report, errors.New("private schedule storage unavailable")
	}
	records, err := private.schedules(ctx, did)
	if err != nil {
		return report, err
	}
	if err = s.repairAndImport(ctx, did, records); err != nil {
		return report, err
	}
	jobs, err := s.store.ListScheduleJobs(ctx, did)
	if err != nil {
		return report, err
	}
	byKey := map[string]*scheduledata.ScheduledJob{}
	for _, job := range jobs {
		byKey[job.RKey] = &job
		if _, ok := records[job.RKey]; !ok {
			return report, httpx.Named(http.StatusConflict, "ScheduleRecordMissing", "A scheduled job is missing its PDS record. Its migration could not be verified.")
		}
	}
	publicSchedules, err := private.public.publicSchedules(ctx, did)
	if err != nil {
		return report, err
	}
	for k, record := range records {
		job := byKey[k]
		if job == nil {
			imported, valid := legacyJob(did, k, record.Value)
			if !valid || (imported.Status != scheduling.StatusPublished && imported.Status != scheduling.StatusCanceled) {
				return report, httpx.Named(http.StatusConflict, "ScheduleOwnershipUnconfirmed", "An existing schedule could not be matched to a scheduling job. Its public copy was retained.")
			}
			if err = s.store.InsertScheduleJobIfMissing(ctx, imported, scheduling.ScheduleTimestamp(time.Now())); err != nil {
				return report, err
			}
			job = &imported
		}
		if job.RecordType != record.Value.Collection() || job.PublishRKey != record.Value.Text("publishRkey") {
			return report, scheduleConflict()
		}
		switch record.Value.Collection() {
		case scheduling.DocumentCollection:
			report.Articles++
		case scheduling.SocialCollection:
			report.Posts++
		default:
			return report, scheduleConflict()
		}
		if old, exists := publicSchedules[k]; exists {
			root, err := private.root(ctx, did, scheduling.ScheduleCollection, k)
			if err != nil {
				return report, err
			}
			if root == nil || root.CID != old.CID {
				return report, scheduleConflict()
			}
			if err = private.retire(ctx, did, scheduling.ScheduleCollection, k, root.CID); err != nil {
				return report, err
			}
		}
	}
	remaining, err := private.public.publicSchedules(ctx, did)
	if err != nil {
		return report, err
	}
	if len(remaining) != 0 {
		return report, scheduleConflict()
	}
	if err := private.verifyInventory(ctx, did, records); err != nil {
		return report, err
	}
	report.Verified = true
	return report, nil
}

// Only the exact verified immutable root can retire its public counterpart.
// A failed delete can be an ambiguous success; the subsequent trusted read
// distinguishes that case from denied cleanup or a concurrent rewrite.
func (s *privateScheduleStore) retire(ctx context.Context, did, c, k, cid string) error {
	if c != scheduling.ScheduleCollection {
		return errors.New("invalid schedule cleanup collection")
	}
	old, err := s.public.getPublic(ctx, did, c, k)
	if err != nil || old == nil {
		return err
	}
	if old.CID != cid {
		return scheduleConflict()
	}
	saved, err := s.read(ctx, did, c, k)
	if err != nil {
		return err
	}
	if saved == nil || saved.CID != cid || !equalJSON(old.Value, saved.Value) {
		return scheduleConflict()
	}
	body, _ := json.Marshal(map[string]string{"repo": did, "collection": c, "rkey": k, "swapRecord": cid})
	_, deleteErr := s.public.rpc(ctx, did, http.MethodPost, "com.atproto.repo.deleteRecord", nil, body)
	old, err = s.public.getPublic(ctx, did, c, k)
	if err != nil {
		return err
	}
	if old == nil {
		return nil
	}
	if deleteErr != nil {
		return deleteErr
	}
	return scheduleConflict()
}

func (s *privateScheduleStore) verifyInventory(ctx context.Context, did string, schedules map[string]storedRecord) error {
	revisions, err := s.list(ctx, did, scheduleRevision)
	if err != nil {
		return err
	}
	roots, err := s.list(ctx, did, scheduling.ScheduleCollection)
	if err != nil {
		return err
	}
	if len(roots) != len(schedules) {
		return scheduleConflict()
	}
	for key, root := range roots {
		head, err := privateHead(did, scheduling.ScheduleCollection, key, root, func(key string) (*storedRecord, error) {
			r, ok := revisions[key]
			if !ok {
				return nil, nil
			}
			delete(revisions, key)
			return &r, nil
		})
		if err != nil {
			return err
		}
		if old, ok := schedules[key]; !ok || old.CID != head.CID {
			return scheduleConflict()
		}
	}
	for _, revision := range revisions {
		// Historical calendar revisions are outside the schedule migration.
		if revision.Value.Text("collection") != scheduling.CalendarCollection {
			return httpx.Named(http.StatusConflict, "ScheduleRecordMissing", "A private scheduling revision could not be matched to its original record.")
		}
	}
	return nil
}
