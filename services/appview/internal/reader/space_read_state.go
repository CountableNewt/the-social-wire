package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

type spaceReaderFactory func(context.Context, string, string) (readstate.SpaceJournalRepository, error)

func (s *service) spaceRepository(r *http.Request) (readstate.SpaceJournalRepository, bool, error) {
	var body struct {
		DelegationToken        string `json:"delegationToken"`
		ImportLegacyEntryMarks bool   `json:"importLegacyEntryMarks"`
	}
	if err := httpx.DecodeJSON(r, &body, 64*1024); err != nil {
		return nil, false, err
	}
	if s.spaceReader == nil || body.DelegationToken == "" || len(body.DelegationToken) > 32768 {
		return nil, false, httpx.Status(http.StatusBadRequest)
	}
	repository, err := s.spaceReader(r.Context(), reqctx.ViewerDID(r.Context()), body.DelegationToken)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(r.Context().Err(), context.DeadlineExceeded) {
			return nil, false, spaceSyncError(context.DeadlineExceeded)
		}
		return nil, false, httpx.Errorf(http.StatusBadGateway, "Personal Space authorization failed")
	}
	return repository, body.ImportLegacyEntryMarks, nil
}

// Read authority and freeze receipt in one snapshot. Repeated begin requests
// for a verified or already frozen revision need no writer checkout.
func spaceMigrationStatus(ctx context.Context, db rowsQueryer, viewer string) (readstate.Status, *int64, error) {
	status := readstate.Status{Authority: readstate.AuthorityAppView, MigrationState: readstate.MigrationNotStarted}
	var manifest *string
	var frozen *int64
	err := db.QueryRowContext(ctx, `SELECT COALESCE(a.legacy_revision,0),a.manifest,a.manifest_cid,COALESCE(a.projection_ready,1),m.legacy_revision
		FROM (SELECT ? AS viewer_did) v
		LEFT JOIN appview_pds_read_state_authority a ON a.viewer_did=v.viewer_did
		LEFT JOIN appview_space_read_state_migration m ON m.viewer_did=v.viewer_did`, viewer).
		Scan(&status.LegacyRevision, &manifest, &status.ManifestCID, &status.ProjectionReady, &frozen)
	if err != nil {
		return status, nil, err
	}
	status, err = decodeStatusManifest(status, manifest, viewer)
	return status, frozen, err
}

func spaceSyncError(err error) error {
	if errors.Is(err, context.DeadlineExceeded) || lostStatusSession(err) {
		return &httpx.Error{Status: http.StatusServiceUnavailable, Name: "ReadStateTemporarilyUnavailable", Message: "Read history synchronization is temporarily unavailable. Please retry.", Err: err}
	}
	return err
}

// Freeze legacy AppView mutations in the same write transaction that records
// the export revision. Sidebar projection changes can advance that revision
// while marks remain frozen. A new export must use the current revision.
func (s *service) beginSpaceReadState(w http.ResponseWriter, r *http.Request) error {
	if _, _, err := s.spaceRepository(r); err != nil {
		return err
	}
	viewer, ctx := reqctx.ViewerDID(r.Context()), r.Context()
	status, frozen, err := spaceMigrationStatus(ctx, s.db.Reader(), viewer)
	if err != nil {
		return spaceSyncError(err)
	}
	if status.Authority == readstate.AuthorityPDS || frozen != nil && *frozen == status.LegacyRevision {
		return pdsJSON(w, status)
	}
	err = s.db.Write(ctx, func(tx *sql.Tx) error {
		var err error
		status, err = pdsStatus(ctx, tx, viewer)
		if err != nil {
			return err
		}
		if status.Authority == readstate.AuthorityPDS {
			return nil
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO appview_space_read_state_migration(viewer_did,legacy_revision) VALUES(?,?)
			ON CONFLICT(viewer_did) DO UPDATE SET legacy_revision=excluded.legacy_revision
			WHERE legacy_revision<>excluded.legacy_revision`, viewer, status.LegacyRevision)
		return err
	})
	if err != nil {
		return spaceSyncError(err)
	}
	return pdsJSON(w, status)
}

func (s *service) confirmSpaceReadState(w http.ResponseWriter, r *http.Request) (retErr error) {
	// Leave headroom before the 300s hosting and HTTP write limits.
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Minute)
	defer cancel()
	var phase string
	setPhase := func(name string) {
		phase = name
		setFeedPhase(ctx, name)
	}
	setPhase("authorize-space")
	defer func() {
		if retErr != nil && (errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(retErr, context.DeadlineExceeded)) {
			slog.WarnContext(ctx, "Space read history confirmation timed out", "phase", phase)
		}
	}()
	r = r.WithContext(ctx)
	repository, importMarks, err := s.spaceRepository(r)
	if err != nil {
		return err
	}
	viewer := reqctx.ViewerDID(ctx)
	// A concurrent confirmation may install an action after this scan starts.
	// Retry the authenticated scan before reporting a missing journal record.
	for range 2 {
		err := s.confirmSpaceJournal(ctx, w, viewer, repository, importMarks, setPhase)
		if !errors.Is(err, errRefreshSpaceJournal) {
			if err != nil && ctx.Err() != nil {
				return spaceSyncError(ctx.Err())
			}
			return spaceSyncError(err)
		}
	}
	return invalidGeneration()
}

var errRefreshSpaceJournal = errors.New("refresh Space journal snapshot")

func (s *service) confirmSpaceJournal(ctx context.Context, w http.ResponseWriter, viewer string, repository readstate.SpaceJournalRepository, importMarks bool, setPhase func(string)) error {
	setPhase("read-authority")
	prior, err := pdsStatusFromPool(ctx, s.db.Reader(), viewer)
	if err != nil {
		return err
	}
	scope := readstate.SpaceJournalScope{ViewerDID: viewer, SpaceURI: "at:space/" + viewer + "/app.thesocialwire.personal/self"}
	setPhase("verify-journal")
	journal, err := readstate.LoadSpaceJournal(ctx, scope, repository, readstate.LoadLimits{})
	if errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	if err != nil || journal.Baseline == nil {
		return invalidGeneration()
	}
	// The source records are immutable migration history. Normal journal
	// confirmations reuse the installed sequence-zero entries. On initial
	// activation, restoration, or explicit import, verify the Space copies.
	marks := map[string]string{}
	if importMarks || prior.Storage != "space" || !prior.ProjectionReady {
		setPhase("verify-historical-marks")
		marks, err = historicalEntryMarks(ctx, viewer, repository)
		if err != nil {
			return err
		}
	}
	var frozenBaselineErr error
	if prior.Authority == readstate.AuthorityPDS && prior.Storage != "space" {
		setPhase("verify-frozen-baseline")
		frozenBaselineErr = s.verifyFrozenSpaceBaseline(ctx, viewer, scope.SpaceURI, journal.Baseline)
		if errors.Is(frozenBaselineErr, context.DeadlineExceeded) {
			return frozenBaselineErr
		}
	}
	setPhase("verify-journal")
	references := slices.Clone(journal.CommitReferences)
	slices.SortFunc(references, func(a, b readstate.Reference) int {
		if a.URI < b.URI {
			return -1
		}
		if a.URI > b.URI {
			return 1
		}
		return 0
	})
	digest, err := readstate.SpaceJournalCommitDigest(references)
	if err != nil {
		return err
	}
	// An authenticated, fully verified journal with the installed digest
	// needs no writes. Re-read after scanning so a concurrent installation
	// or a newly stale projection is still observed.
	isInstalled := func(status readstate.Status) bool {
		return !(importMarks && len(marks) > 0) && status.Storage == "space" && status.ProjectionReady && status.ManifestCID != nil && *status.ManifestCID == digest
	}
	setPhase("recheck-authority")
	if isInstalled(prior) {
		current, err := pdsStatusFromPool(ctx, s.db.Reader(), viewer)
		if err != nil {
			return err
		}
		if isInstalled(current) {
			return pdsJSON(w, current)
		}
	}
	location, _ := json.Marshal(map[string]string{"storage": "space", "spaceUri": scope.SpaceURI})
	var status readstate.Status
	setPhase("begin-projection")
	err = s.db.Write(ctx, func(tx *sql.Tx) error {
		setPhase("check-projection")
		current, frozen, err := spaceMigrationStatus(ctx, tx, viewer)
		if err != nil {
			return err
		}
		if importMarks && len(marks) > 0 && current.Storage == "space" && current.ProjectionReady {
			setPhase("check-historical-marks")
			installed, err := historicalMarksInstalled(ctx, tx, viewer, marks)
			if err != nil {
				return err
			}
			if installed {
				clear(marks) // A non-nil map preserves sequence-zero rows during a rebuild.
			}
		}
		if isInstalled(current) {
			status = current
			return nil
		}
		if current.Storage != "space" {
			if current.Storage != prior.Storage || current.Authority != prior.Authority ||
				current.ManifestCID != nil && (prior.ManifestCID == nil || *current.ManifestCID != *prior.ManifestCID) {
				return errRefreshSpaceJournal
			}
			if frozenBaselineErr != nil {
				return frozenBaselineErr
			}
		}
		if current.Authority == readstate.AuthorityAppView {
			restore, err := canRestorePrivateProjection(ctx, tx, viewer)
			if err != nil {
				return err
			}
			// A complete authenticated PDS journal is canonical when all local
			// authority and legacy state are absent. Rebuilds must not require
			// the public source or a now-lost SQL migration receipt.
			if !restore {
				// A complete legacy export can also be confirmed directly after a
				// lost receipt or a sidebar-only revision bump. Compare every row
				// inside this write transaction before installing the PDS journal.
				// Public-generation baselines retain their original fence requirement.
				if len(journal.Baseline.Sources) != 0 && (frozen == nil || *frozen != current.LegacyRevision) {
					return migrationError("revisionChanged")
				}
				baseline, err := readstate.NewProjection(journal.Baseline.Operations, journal.Baseline.LastSequence, readstate.ProjectionSource{ProtocolVersion: 2})
				if err != nil {
					return invalidGeneration()
				}
				if err := verifyLegacyParity(ctx, tx, viewer, baseline, len(journal.Baseline.Sources) == 0); err != nil {
					return err
				}
			}
		}
		setPhase("check-commits")
		rows, err := tx.QueryContext(ctx, "SELECT uri,cid FROM appview_space_journal_commits WHERE viewer_did=?", viewer)
		if err != nil {
			return err
		}
		known := map[string]string{}
		for rows.Next() {
			var uri, cid string
			if err := rows.Scan(&uri, &cid); err != nil {
				rows.Close()
				return err
			}
			known[uri] = cid
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return err
		}
		observed := map[string]string{}
		for _, ref := range references {
			observed[ref.URI] = ref.CID
		}
		for uri, cid := range known {
			if _, ok := observed[uri]; !ok {
				return errRefreshSpaceJournal
			}
			if observed[uri] != cid {
				return invalidGeneration()
			}
		}
		if ops := exactAppend(scope, journal, known, current); len(ops) > 0 && len(marks) == 0 {
			setPhase("append-exact")
			err = installExactAppend(ctx, tx, viewer, string(location), digest, ops)
		} else {
			setPhase("rebuild-projection")
			err = installProjection(ctx, tx, viewer, string(location), digest, journal.Projection, marks)
		}
		if err != nil {
			return err
		}
		setPhase("record-commits")
		commits := projectionBatch{tx: tx, insert: "INSERT INTO appview_space_journal_commits"}
		for _, ref := range references {
			if _, exists := known[ref.URI]; !exists {
				if err := commits.add(ctx, viewer, ref.URI, ref.CID); err != nil {
					return err
				}
			}
		}
		if err := commits.flush(ctx); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM appview_space_read_state_migration WHERE viewer_did=?", viewer); err != nil {
			return err
		}
		status, err = pdsStatus(ctx, tx, viewer)
		return err
	})
	if err != nil {
		return err
	}
	return pdsJSON(w, status)
}

func (s *service) verifyFrozenSpaceBaseline(ctx context.Context, viewer, space string, baseline *readstate.SpaceJournalBaseline) error {
	if s.generationFetcher == nil {
		return invalidGeneration()
	}
	frozen, err := s.generationFetcher.Fetch(ctx, viewer, readstate.ManifestCollection, "self", nil)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return err
		}
		return invalidGeneration()
	}
	if readstate.VerifyRecordCID(frozen.JSON, frozen.CID) != nil {
		return invalidGeneration()
	}
	var marker struct {
		Type     string `json:"$type"`
		Version  int    `json:"version"`
		SpaceURI string `json:"spaceUri"`
		Source   struct {
			URI   string          `json:"uri"`
			CID   string          `json:"cid"`
			Value json.RawMessage `json:"value"`
		} `json:"source"`
	}
	if json.Unmarshal(frozen.JSON, &marker) != nil || marker.Type != readstate.ManifestCollection || marker.Version != 3 || marker.SpaceURI != space || marker.Source.URI != "at://"+viewer+"/"+readstate.ManifestCollection+"/self" || readstate.VerifyRecordCID(marker.Source.Value, marker.Source.CID) != nil {
		return invalidGeneration()
	}
	manifest, err := readstate.DecodeManifest(marker.Source.Value)
	if err != nil {
		return invalidGeneration()
	}
	projection, err := readstate.LoadRecords(ctx, manifest, viewer, readstate.LoadLimits{}, func(ctx context.Context, ref readstate.Reference) ([]byte, error) {
		if err := readstate.ValidateReference(ref, viewer); err != nil {
			return nil, err
		}
		key := ref.URI[len("at://"+viewer+"/"+readstate.ChunkCollection+"/"):]
		record, err := s.generationFetcher.Fetch(ctx, viewer, readstate.ChunkCollection, key, &ref.CID)
		if err != nil {
			return nil, err
		}
		return record.Verified(viewer, readstate.ChunkCollection, key)
	})
	if errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	if err != nil {
		return invalidGeneration()
	}
	if len(baseline.Sources) != 1 || baseline.Sources[0] != (readstate.Reference{URI: marker.Source.URI, CID: marker.Source.CID}) {
		return invalidGeneration()
	}
	matches, err := readstate.SpaceJournalBaselineMatchesProjection(*baseline, projection)
	if err != nil || !matches {
		return invalidGeneration()
	}
	return nil
}

// Recovery is narrower than an empty-looking legacy projection: an existing
// authority row or frozen export remains authoritative even with zero rows.
func canRestorePrivateProjection(ctx context.Context, tx *sql.Tx, viewer string) (bool, error) {
	var retained bool
	err := tx.QueryRowContext(ctx, `SELECT
        EXISTS(SELECT 1 FROM appview_pds_read_state_authority WHERE viewer_did=?) OR
        EXISTS(SELECT 1 FROM read_marks WHERE viewer_did=?) OR
        EXISTS(SELECT 1 FROM appview_unread_overrides WHERE viewer_did=?) OR
        EXISTS(SELECT 1 FROM appview_publication_read_floors WHERE viewer_did=?) OR
        EXISTS(SELECT 1 FROM appview_space_read_state_migration WHERE viewer_did=?)`,
		viewer, viewer, viewer, viewer, viewer).Scan(&retained)
	return !retained, err
}
