package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
)

type spaceReaderFactory func(context.Context, string, string) (readstate.SpaceJournalRepository, error)

func (s *service) spaceRepository(r *http.Request) (readstate.SpaceJournalRepository, error) {
	var body struct {
		DelegationToken string `json:"delegationToken"`
	}
	if err := httpx.DecodeJSON(r, &body, 64*1024); err != nil {
		return nil, err
	}
	if s.spaceReader == nil || body.DelegationToken == "" || len(body.DelegationToken) > 32768 {
		return nil, httpx.Status(http.StatusBadRequest)
	}
	repository, err := s.spaceReader(r.Context(), reqctx.ViewerDID(r.Context()), body.DelegationToken)
	if err != nil {
		return nil, httpx.Errorf(http.StatusBadGateway, "Personal Space authorization failed")
	}
	return repository, nil
}

// Freeze legacy AppView mutations in the same write transaction that records
// the export revision. Sidebar projection changes can advance that revision
// while marks remain frozen. A new export must use the current revision.
func (s *service) beginSpaceReadState(w http.ResponseWriter, r *http.Request) error {
	if _, err := s.spaceRepository(r); err != nil {
		return err
	}
	viewer, ctx := reqctx.ViewerDID(r.Context()), r.Context()
	var status readstate.Status
	err := s.db.Write(ctx, func(tx *sql.Tx) error {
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
		return err
	}
	return pdsJSON(w, status)
}

func (s *service) confirmSpaceReadState(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	r = r.WithContext(ctx)
	repository, err := s.spaceRepository(r)
	if err != nil {
		return err
	}
	viewer := reqctx.ViewerDID(ctx)
	// A concurrent confirmation may install an action after this scan starts.
	// Retry the authenticated scan before reporting a missing journal record.
	for range 2 {
		err := s.confirmSpaceJournal(ctx, w, viewer, repository)
		if !errors.Is(err, errRefreshSpaceJournal) {
			return err
		}
	}
	return invalidGeneration()
}

var errRefreshSpaceJournal = errors.New("refresh Space journal snapshot")

func (s *service) confirmSpaceJournal(ctx context.Context, w http.ResponseWriter, viewer string, repository readstate.SpaceJournalRepository) error {
	prior, err := pdsStatus(ctx, s.db.Reader(), viewer)
	if err != nil {
		return err
	}
	scope := readstate.SpaceJournalScope{ViewerDID: viewer, SpaceURI: "at:space/" + viewer + "/app.thesocialwire.personal/self"}
	journal, err := readstate.LoadSpaceJournal(ctx, scope, repository, readstate.LoadLimits{})
	if err != nil || journal.Baseline == nil {
		return invalidGeneration()
	}
	var frozenBaselineErr error
	if prior.Authority == readstate.AuthorityPDS && prior.Storage != "space" {
		frozenBaselineErr = s.verifyFrozenSpaceBaseline(ctx, viewer, scope.SpaceURI, journal.Baseline)
	}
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
		return status.Storage == "space" && status.ProjectionReady && status.ManifestCID != nil && *status.ManifestCID == digest
	}
	if isInstalled(prior) {
		current, err := pdsStatus(ctx, s.db.Reader(), viewer)
		if err != nil {
			return err
		}
		if isInstalled(current) {
			return pdsJSON(w, current)
		}
	}
	location, _ := json.Marshal(map[string]string{"storage": "space", "spaceUri": scope.SpaceURI})
	var status readstate.Status
	err = s.db.Write(ctx, func(tx *sql.Tx) error {
		current, err := pdsStatus(ctx, tx, viewer)
		if err != nil {
			return err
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
				var revision int64
				if err := tx.QueryRowContext(ctx, "SELECT legacy_revision FROM appview_space_read_state_migration WHERE viewer_did=?", viewer).Scan(&revision); err != nil {
					return invalidGeneration()
				}
				if revision != current.LegacyRevision {
					return migrationError("revisionChanged")
				}
				baseline, err := readstate.NewProjection(journal.Baseline.Operations, journal.Baseline.LastSequence, readstate.ProjectionSource{ProtocolVersion: 2})
				if err != nil {
					return invalidGeneration()
				}
				if err := verifyLegacyParity(ctx, tx, viewer, baseline); err != nil {
					return err
				}
			}
		}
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
		if err := installProjection(ctx, tx, viewer, string(location), digest, journal.Projection); err != nil {
			return err
		}
		commits := projectionBatch{tx: tx, insert: "INSERT INTO appview_space_journal_commits", row: "(?,?,?)"}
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
