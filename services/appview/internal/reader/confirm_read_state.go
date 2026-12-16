package reader

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/atproto"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/reqctx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
)

type strictPDSResolver struct {
	resolver *atproto.Resolver
}

func (s strictPDSResolver) ResolvePDS(ctx context.Context, viewer string) (string, error) {
	return s.resolver.ResolvePDSBaseStrict(ctx, viewer, atproto.EndpointPublicHTTPS)
}

func (s *service) confirmReadState(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		ManifestCID            string `json:"manifestCid"`
		ExpectedLegacyRevision *int64 `json:"expectedLegacyRevision"`
	}
	if err := httpx.DecodeJSON(r, &body, 0); err != nil {
		return err
	}
	if body.ManifestCID == "" || len(body.ManifestCID) > 256 {
		return httpx.Errorf(http.StatusBadRequest, "manifestCid is required")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	status, err := s.confirmGeneration(ctx, reqctx.ViewerDID(ctx), body.ManifestCID, body.ExpectedLegacyRevision)
	if err != nil {
		return err
	}
	return pdsJSON(w, status)
}

func (s *service) confirmGeneration(ctx context.Context, viewer, manifestCID string, expectedRevision *int64) (readstate.Status, error) {
	var empty readstate.Status
	if s.generationFetcher == nil {
		return empty, httpx.Status(http.StatusServiceUnavailable)
	}
	select {
	case s.confirmationSlots <- struct{}{}:
		defer func() { <-s.confirmationSlots }()
	case <-ctx.Done():
		return empty, ctx.Err()
	}
	record, err := s.generationFetcher.Fetch(ctx, viewer, readstate.ManifestCollection, "self", nil)
	if err != nil || record.CID != manifestCID {
		return empty, httpx.Errorf(http.StatusConflict, "Read-state manifest changed; refresh and retry")
	}
	manifest, err := record.VerifiedManifest(viewer)
	if err != nil {
		return empty, invalidGeneration()
	}
	projection, err := readstate.LoadRecords(ctx, manifest, viewer, readstate.LoadLimits{},
		func(ctx context.Context, reference readstate.Reference) ([]byte, error) {
			if cached, ok := s.verifiedChunks.Value(reference, time.Now()); ok {
				return cached, nil
			}
			if err := readstate.ValidateReference(reference, viewer); err != nil {
				return nil, err
			}
			at, ok := atproto.ParseRecordURI(reference.URI)
			if !ok || at.Repo != viewer {
				return nil, readstate.ErrInvalidReference
			}
			record, err := s.generationFetcher.Fetch(ctx, viewer, at.Collection, at.RKey, &reference.CID)
			if err != nil {
				return nil, err
			}
			if record.CID != reference.CID {
				return nil, readstate.ErrIncompleteGeneration
			}
			data, err := record.Verified(viewer, at.Collection, at.RKey)
			if err != nil {
				return nil, err
			}
			if err := s.verifiedChunks.Insert(data, reference, time.Now()); err != nil {
				return nil, err
			}
			return data, nil
		})
	if err != nil {
		return empty, invalidGeneration()
	}
	current, err := s.generationFetcher.Fetch(ctx, viewer, readstate.ManifestCollection, "self", nil)
	if err != nil || current.CID != manifestCID || current.URI != record.URI {
		return empty, httpx.Errorf(http.StatusConflict, "Read-state manifest changed during verification")
	}
	if _, err := current.VerifiedManifest(viewer); err != nil {
		return empty, invalidGeneration()
	}
	return s.activateGeneration(ctx, viewer, manifestCID, manifest, projection, expectedRevision)
}

func invalidGeneration() error {
	return httpx.Errorf(http.StatusConflict, "Read-state generation is invalid or incomplete")
}

func (s *service) activateGeneration(ctx context.Context, viewer, manifestCID string, manifest readstate.Manifest,
	projection *readstate.Projection, expectedRevision *int64) (readstate.Status, error) {
	var status readstate.Status
	if manifestCID == "" || projection == nil || projection.LastSequence != manifest.LastSequence || projection.ProtocolVersion != manifest.Version {
		return status, invalidGeneration()
	}
	if err := readstate.ValidateManifest(manifest, viewer); err != nil {
		return status, invalidGeneration()
	}
	encodedManifest, err := json.Marshal(manifest)
	if err != nil {
		return status, err
	}
	err = s.db.Write(ctx, func(tx *sql.Tx) error {
		if s.recoveryClaim != nil {
			var owned bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pds_recovery_jobs WHERE viewer_did=? AND status='running' AND lease_owner=? AND lease_until_us>?)`, viewer, s.recoveryClaim.owner, time.Now().UnixMicro()).Scan(&owned); err != nil {
				return err
			}
			if !owned {
				return errors.New("read-state recovery lease lost")
			}
		}
		prior, err := pdsStatus(ctx, tx, viewer)
		if err != nil {
			return err
		}
		if prior.Storage == "space" {
			return invalidGeneration()
		}
		if prior.Authority == readstate.AuthorityAppView {
			if manifest.Version != 1 {
				return migrationError("parityMismatch")
			}
			if expectedRevision == nil || *expectedRevision != prior.LegacyRevision {
				return migrationError("revisionChanged")
			}
			if err := verifyLegacyParity(ctx, tx, viewer, projection, false); err != nil {
				return err
			}
		} else {
			if prior.Manifest == nil || prior.ManifestCID == nil {
				return invalidGeneration()
			}
			if err := readstate.ValidateManifestTransition(*prior.Manifest, *prior.ManifestCID, manifest, manifestCID); err != nil {
				return invalidGeneration()
			}
			if prior.ProjectionReady && *prior.ManifestCID == manifestCID {
				status = prior
				return nil
			}
			if prior.ProjectionReady && readstate.IsMaintenanceTransition(prior.Manifest, manifest) {
				_, err := tx.ExecContext(ctx, "UPDATE appview_pds_read_state_authority SET manifest=?,manifest_cid=? WHERE viewer_did=?",
					string(encodedManifest), manifestCID, viewer)
				if err != nil {
					return err
				}
				status, err = pdsStatus(ctx, tx, viewer)
				return err
			}
		}
		if err := installProjection(ctx, tx, viewer, string(encodedManifest), manifestCID, projection, nil); err != nil {
			return err
		}
		status, err = pdsStatus(ctx, tx, viewer)
		return err
	})
	return status, err
}

func verifyLegacyParity(ctx context.Context, tx *sql.Tx, viewer string, projection *readstate.Projection, exactBaseline bool) error {
	// Each legacy floor is a read checkpoint. An article covered by either
	// checkpoint is read; later exact operations can override that baseline.
	// Verify the checkpoints individually, including their timestamp tie-breaks.
	bySequence := make(map[int64][]readstate.Operation, len(projection.Operations))
	for _, op := range projection.Operations {
		bySequence[op.Sequence] = append(bySequence[op.Sequence], op)
	}
	// Confirmation verifies the whole export in one ordered cursor. Reissuing
	// OFFSET queries would repeatedly sort and skip the preceding rows.
	rows, err := tx.QueryContext(ctx, orderedLegacyRows, viewer, viewer, viewer)
	if err != nil {
		return err
	}
	defer rows.Close()
	var sequence int64
	for rows.Next() {
		row, err := scanLegacyRow(rows)
		if err != nil {
			return err
		}
		sequence++
		ops := bySequence[sequence]
		if len(ops) == 0 {
			return migrationError("parityMismatch")
		}
		for _, op := range ops {
			if !matchesLegacyOperation(row, op) {
				return migrationError("parityMismatch")
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if exactBaseline && projection.LastSequence != sequence {
		return migrationError("parityMismatch")
	}
	return nil
}

func matchesLegacyOperation(row readstate.LegacyRow, op readstate.Operation) bool {
	actionTime, actionErr := readstate.ParseDate(op.ActedAt)
	priorTime, priorErr := readstate.ParseDate(row.ActedAt)
	if actionErr != nil || priorErr != nil || !actionTime.Equal(priorTime) || op.Calendar != nil {
		return false
	}
	if row.Boundary != nil {
		if op.State != readstate.StateRead || op.Selection != readstate.SelectionBoundaries || len(op.Boundaries) != 1 {
			return false
		}
		a, b := op.Boundaries[0], *row.Boundary
		return a.CreatedAt == b.CreatedAt && sameOptionalString(a.EntryID, b.EntryID) &&
			a.Scope.PublicationID == b.Scope.PublicationID && a.Scope.AuthorDID == b.Scope.AuthorDID &&
			slices.Equal(a.Scope.PublicationSiteKeys, b.Scope.PublicationSiteKeys)
	}
	expected := readstate.StateUnread
	if row.Kind == readstate.LegacyRead {
		expected = readstate.StateRead
	}
	return row.SubjectURI != nil && op.State == expected && op.Selection == readstate.SelectionExact &&
		len(op.SubjectURIs) == 1 && op.SubjectURIs[0] == *row.SubjectURI
}

func installProjection(ctx context.Context, tx *sql.Tx, viewer, manifest, cid string, projection *readstate.Projection, historical map[string]string) error {
	if _, err := tx.ExecContext(ctx, "UPDATE appview_pds_projection_write SET active=1 WHERE singleton=1"); err != nil {
		return err
	}
	for _, table := range []string{"appview_pds_read_state_exact", "appview_pds_read_state_boundaries",
		"read_marks", "appview_unread_overrides", "appview_publication_read_floors"} {
		filter := " WHERE viewer_did=?"
		if historical != nil && table == "appview_pds_read_state_exact" {
			filter += " AND sequence<>0"
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+filter, viewer); err != nil {
			return err
		}
	}
	exact := projectionBatch{tx: tx, insert: "INSERT INTO appview_pds_read_state_exact", conflict: `
		ON CONFLICT(viewer_did,subject_uri) DO UPDATE SET sequence=excluded.sequence,is_read=excluded.is_read,acted_at=excluded.acted_at
		WHERE sequence < excluded.sequence OR (sequence=0 AND excluded.sequence=0 AND excluded.acted_at<acted_at)`}
	// Journal operations start at sequence one, so any later explicit unread
	// or matching boundary always overrides an imported first-read marker.
	for subject, stamp := range historical {
		if err := exact.add(ctx, viewer, subject, 0, true, stamp); err != nil {
			return err
		}
	}
	boundaries := projectionBatch{tx: tx, insert: `INSERT OR REPLACE INTO appview_pds_read_state_boundaries
		(viewer_did,sequence,rule_key,is_read,acted_at,author_did,scope_keys,boundary_at,boundary_uri,boundary_at_us)`}
	// Visit newest first so a repeated mark-all does not join the same
	// publication history once per action. Keep older wider ranges.
	operations := slices.Clone(projection.Operations)
	slices.SortFunc(operations, func(a, b readstate.Operation) int { return cmp.Compare(b.Sequence, a.Sequence) })
	type scopeKey struct{ author, sites string }
	type cutoff struct {
		micros int64
		uri    *string
	}
	widest := map[scopeKey]cutoff{}
	seen := map[string]bool{}
	for _, op := range operations {
		for _, id := range op.SubjectURIs {
			if seen[id] {
				continue
			}
			seen[id] = true
			if err := exact.add(ctx, viewer, id, op.Sequence, op.State == readstate.StateRead, op.ActedAt); err != nil {
				return err
			}
		}
		for _, boundary := range op.Boundaries {
			key, err := json.Marshal(boundary)
			if err != nil {
				return err
			}
			siteKeys := boundary.Scope.PublicationSiteKeys
			if siteKeys == nil {
				siteKeys = []string{}
			}
			keys, err := json.Marshal(siteKeys)
			if err != nil {
				return err
			}
			boundaryMicros, err := sqlitedb.TimestampMicroseconds(boundary.CreatedAt)
			if err != nil {
				return err
			}
			scope := scopeKey{boundary.Scope.AuthorDID, string(keys)}
			if newer, ok := widest[scope]; ok && (newer.micros > boundaryMicros || newer.micros == boundaryMicros && (newer.uri == nil || boundary.EntryID != nil && *newer.uri >= *boundary.EntryID)) {
				continue
			}
			widest[scope] = cutoff{boundaryMicros, boundary.EntryID}
			if err := boundaries.add(ctx, viewer, op.Sequence, string(key), op.State == readstate.StateRead,
				op.ActedAt, boundary.Scope.AuthorDID, string(keys), boundary.CreatedAt, boundary.EntryID, boundaryMicros); err != nil {
				return err
			}
		}
	}
	if err := exact.flush(ctx); err != nil {
		return err
	}
	if err := boundaries.flush(ctx); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, projectionMarkInsert(len(widest) > 0), viewer); err != nil {
		return err
	}
	return finishProjection(ctx, tx, viewer, manifest, cid)
}

func finishProjection(ctx context.Context, tx *sql.Tx, viewer, manifest, cid string) error {
	if _, err := tx.ExecContext(ctx, `INSERT INTO appview_pds_read_state_authority(viewer_did,manifest,manifest_cid,projection_ready,last_accessed_at)
		VALUES(?,?,?,1,?) ON CONFLICT(viewer_did) DO UPDATE SET manifest=excluded.manifest,
			manifest_cid=excluded.manifest_cid,projection_ready=1,last_accessed_at=excluded.last_accessed_at`,
		viewer, manifest, cid, float64(time.Now().Unix())); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE appview_unread_counters SET dirty=1 WHERE viewer_did=?", viewer); err != nil {
		return err
	}
	if err := invalidateCaches(ctx, tx, viewer); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "UPDATE appview_pds_projection_write SET active=0 WHERE singleton=1")
	return err
}
