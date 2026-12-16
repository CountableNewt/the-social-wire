package reader

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

// Only a verified prefix preserves the sequence numbers of installed rules.
// A late action from another device can sort before an already installed one.
func exactAppend(scope readstate.SpaceJournalScope, journal *readstate.LoadedSpaceJournal, known map[string]string, current readstate.Status) []readstate.Operation {
	if current.Storage != "space" || !current.ProjectionReady || current.ManifestCID == nil || len(known) == 0 || len(known) >= len(journal.CommitReferences) {
		return nil
	}
	refs := make([]readstate.Reference, 0, len(known))
	for uri, cid := range known {
		refs = append(refs, readstate.Reference{URI: uri, CID: cid})
	}
	digest, err := readstate.SpaceJournalCommitDigest(refs)
	if err != nil || digest != *current.ManifestCID {
		return nil
	}
	// The caller has verified that every known URI and CID is still present.
	prefix := len(known) - 1 // one baseline commit
	if prefix >= len(journal.Actions) {
		return nil
	}
	for _, action := range journal.Actions[prefix:] {
		key, err := readstate.SpaceJournalActionKey(scope, action.Parts[0].ActionID)
		if err != nil {
			return nil
		}
		uri, err := readstate.SpaceJournalRecordURI(scope, readstate.SpaceJournalCollection, key)
		if err != nil {
			return nil
		}
		if _, exists := known[uri]; exists {
			return nil
		}
	}
	first := len(journal.Baseline.Operations)
	for _, action := range journal.Actions[:prefix] {
		first += len(action.Parts)
	}
	ops := journal.Projection.Operations[first:]
	for _, op := range ops {
		if op.Selection != readstate.SelectionExact {
			return nil
		}
	}
	return ops
}

// New exact actions outrank every installed boundary. Keep the last action
// per subject and touch only those primary keys, including off-feed articles.
func installExactAppend(ctx context.Context, tx *sql.Tx, viewer, manifest, cid string, ops []readstate.Operation) error {
	latest := map[string]readstate.Operation{}
	for _, op := range ops {
		for _, uri := range op.SubjectURIs {
			latest[uri] = op
		}
	}
	if _, err := tx.ExecContext(ctx, "UPDATE appview_pds_projection_write SET active=1 WHERE singleton=1"); err != nil {
		return err
	}
	rows := make([][]any, 0, 512)
	flush := func() error {
		data, err := json.Marshal(rows)
		if err != nil {
			return err
		}
		for _, query := range []string{
			`INSERT OR REPLACE INTO appview_pds_read_state_exact(viewer_did,subject_uri,sequence,is_read,acted_at)
 SELECT ?1,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') FROM json_each(?2)`,
			`DELETE FROM read_marks WHERE viewer_did=?1 AND subject_uri IN
 (SELECT json_extract(value,'$[0]') FROM json_each(?2) WHERE NOT json_extract(value,'$[2]'))`,
			`INSERT OR REPLACE INTO read_marks(viewer_did,subject_uri,created_at)
 SELECT ?1,json_extract(j.value,'$[0]'),COALESCE(c.created_at,json_extract(j.value,'$[3]'))
 FROM json_each(?2) j LEFT JOIN content_items c ON c.uri=json_extract(j.value,'$[0]')
 WHERE json_extract(j.value,'$[2]')`,
		} {
			if _, err := tx.ExecContext(ctx, query, viewer, string(data)); err != nil {
				return err
			}
		}
		rows = rows[:0]
		return nil
	}
	for uri, op := range latest {
		rows = append(rows, []any{uri, op.Sequence, op.State == readstate.StateRead, op.ActedAt})
		if len(rows) == cap(rows) {
			if err := flush(); err != nil {
				return err
			}
		}
	}
	if len(rows) > 0 {
		if err := flush(); err != nil {
			return err
		}
	}
	return finishProjection(ctx, tx, viewer, manifest, cid)
}
