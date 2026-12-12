package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/httpx"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/isotime"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/sqlitedb"
	"github.com/CountableNewt/the-social-wire/services/appview/internal/thinstore"
)

// Migrate initializes read authority and read-side cache metadata in the
// existing Swift database format.
func Migrate(ctx context.Context, db *sqlitedb.DB) error {
	return db.Write(ctx, func(tx *sql.Tx) error {
		if err := sqlitedb.ExecAll(tx, `
			CREATE TABLE IF NOT EXISTS appview_pds_read_state_authority(
				viewer_did TEXT PRIMARY KEY, legacy_revision INTEGER NOT NULL DEFAULT 0,
				manifest TEXT, manifest_cid TEXT, projection_ready INTEGER NOT NULL DEFAULT 1,
				last_accessed_at REAL NOT NULL DEFAULT 0);
			CREATE TABLE IF NOT EXISTS appview_personal_configuration(viewer_did TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS appview_space_read_state_migration(viewer_did TEXT PRIMARY KEY, legacy_revision INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS appview_space_journal_commits(viewer_did TEXT NOT NULL, uri TEXT NOT NULL, cid TEXT NOT NULL, PRIMARY KEY(viewer_did,uri));
            CREATE TABLE IF NOT EXISTS appview_pds_projection_write(
				singleton INTEGER PRIMARY KEY CHECK(singleton=1), active INTEGER NOT NULL);
			INSERT OR IGNORE INTO appview_pds_projection_write VALUES(1,0);
			CREATE TABLE IF NOT EXISTS appview_pds_read_state_exact(
				viewer_did TEXT NOT NULL, subject_uri TEXT NOT NULL, sequence INTEGER NOT NULL,
				is_read INTEGER NOT NULL, acted_at TEXT NOT NULL, PRIMARY KEY(viewer_did,subject_uri));
			CREATE INDEX IF NOT EXISTS appview_pds_exact_read_subject
                ON appview_pds_read_state_exact(subject_uri,viewer_did) WHERE is_read=1;
			CREATE TABLE IF NOT EXISTS appview_pds_read_state_boundaries(
				viewer_did TEXT NOT NULL, sequence INTEGER NOT NULL, rule_key TEXT NOT NULL,
				is_read INTEGER NOT NULL, acted_at TEXT NOT NULL, author_did TEXT NOT NULL,
				scope_keys TEXT NOT NULL, boundary_at TEXT NOT NULL, boundary_uri TEXT, boundary_at_us INTEGER,
				PRIMARY KEY(viewer_did,sequence,rule_key));
			CREATE INDEX IF NOT EXISTS appview_pds_boundary_lookup
				ON appview_pds_read_state_boundaries(viewer_did,author_did,boundary_at);
			CREATE TABLE IF NOT EXISTS unread_counts_cache (
				viewer_did TEXT NOT NULL, publication_id TEXT NOT NULL, unread_count INTEGER NOT NULL,
				cached_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY(viewer_did,publication_id));
			CREATE TABLE IF NOT EXISTS first_page_cache (
				viewer_did TEXT NOT NULL, publication_id TEXT NOT NULL, json_body TEXT NOT NULL,
				cached_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY(viewer_did,publication_id));
		`); err != nil {
			return err
		}
		if err := migrateBoundaryMicroseconds(ctx, tx); err != nil {
			return err
		}
		for _, table := range []string{"read_marks", "appview_unread_overrides", "appview_publication_read_floors"} {
			for _, op := range []string{"INSERT", "UPDATE", "DELETE"} {
				row := "NEW"
				if op == "DELETE" {
					row = "OLD"
				}
				if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS pds_fence_`+table+"_"+op+" BEFORE "+op+" ON "+table+`
					WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
						AND EXISTS(SELECT 1 FROM appview_pds_read_state_authority WHERE viewer_did=`+row+`.viewer_did AND manifest_cid IS NOT NULL)
					BEGIN SELECT RAISE(ABORT,'PDSReadStateAlreadyMigrated'); END;`); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS space_fence_`+table+"_"+op+" BEFORE "+op+" ON "+table+`
                  WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
                    AND EXISTS(SELECT 1 FROM appview_space_read_state_migration WHERE viewer_did=`+row+`.viewer_did)
                  BEGIN SELECT RAISE(ABORT,'SpaceReadStateMigrationInProgress'); END;`); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS pds_revision_`+table+"_"+op+" AFTER "+op+" ON "+table+`
					WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
					BEGIN
						INSERT INTO appview_pds_read_state_authority(viewer_did,legacy_revision) VALUES(`+row+`.viewer_did,1)
						ON CONFLICT(viewer_did) DO UPDATE SET legacy_revision=legacy_revision+1;
					END;`); err != nil {
					return err
				}
			}
		}
		if err := migrateRecoveryJobs(ctx, tx); err != nil {
			return err
		}
		return migrateReadStateProjectionTriggers(ctx, tx)
	})
}

func migrateReadStateProjectionTriggers(ctx context.Context, tx *sql.Tx) error {
	for _, operation := range []string{"INSERT", "UPDATE", "DELETE"} {
		row := "NEW"
		if operation == "DELETE" {
			row = "OLD"
		}
		if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS pds_scope_revision_`+operation+" AFTER "+operation+` ON appview_publication_scopes
			WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
				AND NOT EXISTS(SELECT 1 FROM appview_pds_read_state_authority WHERE viewer_did=`+row+`.viewer_did AND manifest_cid IS NOT NULL)
			BEGIN
				INSERT INTO appview_pds_read_state_authority(viewer_did,legacy_revision) VALUES(`+row+`.viewer_did,1)
				ON CONFLICT(viewer_did) DO UPDATE SET legacy_revision=legacy_revision+1;
			END;`); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS pds_content_DELETE AFTER DELETE ON content_items
		WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
		BEGIN
			UPDATE appview_pds_projection_write SET active=1 WHERE singleton=1;
			DELETE FROM read_marks WHERE subject_uri=OLD.uri AND viewer_did IN
				(SELECT viewer_did FROM appview_pds_read_state_authority WHERE manifest_cid IS NOT NULL);
			INSERT INTO read_marks(viewer_did,subject_uri,created_at)
				SELECT e.viewer_did,e.subject_uri,e.acted_at FROM appview_pds_read_state_exact e
				JOIN appview_pds_read_state_authority a ON a.viewer_did=e.viewer_did
				WHERE e.subject_uri=OLD.uri AND e.is_read=1 AND a.projection_ready=1;
			UPDATE appview_pds_projection_write SET active=0 WHERE singleton=1;
		END;`); err != nil {
		return err
	}
	for _, operation := range []string{"INSERT", "UPDATE"} {
		if _, err := tx.ExecContext(ctx, "DROP TRIGGER IF EXISTS pds_content_"+operation); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `CREATE TRIGGER IF NOT EXISTS pds_content_`+operation+" AFTER "+operation+` ON content_items
			WHEN (SELECT active FROM appview_pds_projection_write WHERE singleton=1)=0
			BEGIN
				UPDATE appview_pds_projection_write SET active=1 WHERE singleton=1;
				DELETE FROM read_marks WHERE subject_uri=NEW.uri AND viewer_did IN
					(SELECT viewer_did FROM appview_pds_read_state_authority WHERE manifest_cid IS NOT NULL);
				INSERT INTO read_marks(viewer_did,subject_uri,created_at)
					SELECT a.viewer_did,NEW.uri,COALESCE((SELECT acted_at FROM appview_pds_read_state_exact e
						WHERE e.viewer_did=a.viewer_did AND e.subject_uri=NEW.uri),NEW.created_at)
					FROM appview_pds_read_state_authority a
					WHERE a.manifest_cid IS NOT NULL AND a.projection_ready=1 AND COALESCE((SELECT state FROM (
						SELECT e.is_read AS state,e.sequence FROM appview_pds_read_state_exact e
							WHERE e.viewer_did=a.viewer_did AND e.subject_uri=NEW.uri
						UNION ALL
						SELECT b.is_read,b.sequence FROM appview_pds_read_state_boundaries b
							WHERE b.viewer_did=a.viewer_did AND b.author_did=NEW.author_did
							AND (json_array_length(b.scope_keys)=0 OR EXISTS(SELECT 1 FROM json_each(b.scope_keys) WHERE value=NEW.publication_site))
							AND (NEW.created_at_us<b.boundary_at_us
								OR (NEW.created_at_us=b.boundary_at_us AND (b.boundary_uri IS NULL OR NEW.uri<=b.boundary_uri)))
						) ORDER BY sequence DESC LIMIT 1),0)=1;
				UPDATE appview_unread_counters SET dirty=1 WHERE viewer_did IN
					(SELECT viewer_did FROM appview_pds_read_state_authority WHERE manifest_cid IS NOT NULL);
				UPDATE appview_pds_projection_write SET active=0 WHERE singleton=1;
			END;`); err != nil {
			return err
		}
	}
	return nil

}

func requireLegacyWrite(ctx context.Context, db rowsQueryer, viewer string) error {
	var frozen bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM appview_space_read_state_migration WHERE viewer_did=?)", viewer).Scan(&frozen); err != nil {
		return err
	}
	if frozen {
		return httpx.Errorf(http.StatusConflict, "SpaceReadStateRequired: Continue personal Space migration before changing history")
	}
	migrated, err := readAuthority(ctx, db, viewer)
	if migrated {
		return httpx.Errorf(http.StatusConflict, "PDSReadStateRequired: Update your client to change PDS read state")
	}
	return err
}

func changeReadMark(ctx context.Context, db *sqlitedb.DB, viewer, subject string, actedAt time.Time, read bool) error {
	return db.Write(ctx, func(tx *sql.Tx) error {
		if err := requireLegacyWrite(ctx, tx, viewer); err != nil {
			return err
		}
		add, remove := "read_marks", "appview_unread_overrides"
		if !read {
			add, remove = remove, add
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+remove+" WHERE viewer_did = ? AND subject_uri = ?", viewer, subject); err != nil {
			return err
		}
		columns, values := "viewer_did,subject_uri,created_at", "?,?,?"
		actedAtRaw := thinstore.CursorTimestamp(actedAt)
		args := []any{viewer, subject, actedAtRaw}
		if !read {
			columns += ",created_at_us"
			values += ",?"
			micros, err := sqlitedb.TimestampMicroseconds(actedAtRaw)
			if err != nil {
				return err
			}
			args = append(args, micros)
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO "+add+" ("+columns+") VALUES("+values+") "+
			"ON CONFLICT(viewer_did,subject_uri) DO NOTHING", args...); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE appview_unread_counters SET dirty=1
			WHERE viewer_did = ? AND publication_id IN (
				SELECT ps.publication_id FROM appview_publication_scopes ps
				JOIN content_items ci ON ci.author_did = ps.author_did
				WHERE ps.viewer_did = ? AND ci.uri = ?
			)`, viewer, viewer, subject)
		if err != nil {
			return err
		}
		return invalidateCaches(ctx, tx, viewer)
	})
}

func invalidateCaches(ctx context.Context, tx *sql.Tx, viewer string) error {
	for _, table := range []string{"first_page_cache", "unread_counts_cache"} {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE viewer_did = ?", viewer); err != nil {
			return err
		}
	}
	return nil
}

type markAllResponse struct {
	Marked       int                               `json:"marked"`
	ConfirmedAt  isotime.Time                      `json:"confirmedAt"`
	Boundaries   []thinstore.ReadWatermarkBoundary `json:"boundaries"`
	UnreadCounts map[string]int                    `json:"unreadCounts"`
}

// markAll moves each scope's read floor to its newest entry. On Turso every
// statement is an HTTP round trip and a write transaction holds the database
// write lock plus a pooled connection, so the expensive scope reads run in a
// read snapshot first and the write transaction issues a fixed number of
// set-based statements regardless of how many publications are in scope.
func markAll(ctx context.Context, db *sqlitedb.DB, viewer string, scopes []thinstore.PublicationScope, private ...privateArticle) (markAllResponse, error) {
	now := time.Now().UTC().Truncate(time.Microsecond)
	result := markAllResponse{
		ConfirmedAt: isotime.Time{Time: now}, Boundaries: []thinstore.ReadWatermarkBoundary{},
		UnreadCounts: map[string]int{},
	}
	var floors []scopeFloor
	snapshotPhase := "begin"
	err := db.Read(ctx, func(tx *sql.Tx) error {
		snapshotPhase = "counts"
		before, err := counts(ctx, tx, viewer, scopes)
		if err != nil {
			return err
		}
		for _, count := range before {
			result.Marked += count
		}
		if err := privateReadStates(ctx, tx, viewer, private); err != nil {
			return err
		}
		for _, a := range private {
			if !a.item.IsRead {
				result.Marked++
			}
		}
		snapshotPhase = "newest-floors"
		floors, err = newestScopeFloors(ctx, tx, scopes, now)
		if err != nil {
			return err
		}
		snapshotPhase = "commit"
		return nil
	})
	if err != nil {
		logMutationFailure(ctx, "markAllRead", "snapshot", "not_attempted", err, snapshotPhase)
		return result, err
	}
	err = db.Write(ctx, func(tx *sql.Tx) error {
		if err := requireLegacyWrite(ctx, tx, viewer); err != nil {
			return err
		}
		if len(private) > 0 {
			ids := make([]string, len(private))
			for i, a := range private {
				ids[i] = a.item.EntryID
			}
			data, _ := json.Marshal(ids)
			if _, err := tx.ExecContext(ctx, "DELETE FROM appview_unread_overrides WHERE viewer_did=? AND subject_uri IN (SELECT value FROM json_each(?))", viewer, string(data)); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO read_marks(viewer_did,subject_uri,created_at) SELECT ?,value,? FROM json_each(?)", viewer, thinstore.CursorTimestamp(now), string(data)); err != nil {
				return err
			}
		}
		boundaries, err := applyReadFloors(ctx, tx, viewer, floors, now, now.UnixMilli())
		if err != nil {
			return err
		}
		result.Boundaries = boundaries
		return invalidateCaches(ctx, tx, viewer)
	})
	if err != nil {
		logMutationFailure(ctx, "markAllRead", "write", "unknown", err)
		return result, err
	}
	err = db.Read(ctx, func(tx *sql.Tx) error {
		result.UnreadCounts, err = counts(ctx, tx, viewer, scopes)
		return err
	})
	if err != nil {
		logMutationFailure(ctx, "markAllRead", "count-confirmation", "committed", err)
	}
	return result, err
}

// scopeFloor is one publication's candidate read floor. AuthorDID and Sites
// are the matched content predicate (Sites nil means every site of the author).
type scopeFloor struct {
	PublicationID string   `json:"pub"`
	AuthorDID     string   `json:"author"`
	Sites         []string `json:"sites"`
	At            string   `json:"at"`
	Micros        int64    `json:"us"`
	EntryID       *string  `json:"uri"`
	createdAt     time.Time
}

// newestScopeFloors finds every scope's newest unexpired entry in one query.
// Scopes without content (or without matched sites) keep a floor at now.
func newestScopeFloors(ctx context.Context, db rowsQueryer, scopes []thinstore.PublicationScope, now time.Time) ([]scopeFloor, error) {
	rawMatches, err := matches(ctx, db, scopes)
	if err != nil {
		return nil, err
	}
	var matched []feedMatch
	if err := json.Unmarshal(rawMatches, &matched); err != nil {
		return nil, err
	}
	byID := make(map[string]feedMatch, len(matched))
	for _, match := range matched {
		byID[match.PublicationID] = match
	}
	floors := make([]scopeFloor, 0, len(scopes))
	index := make(map[string]int, len(scopes))
	for _, scope := range scopes {
		if _, seen := index[scope.PublicationID]; seen {
			continue
		}
		match := byID[scope.PublicationID]
		index[scope.PublicationID] = len(floors)
		floors = append(floors, scopeFloor{PublicationID: scope.PublicationID, AuthorDID: match.AuthorDID, Sites: match.Sites, createdAt: now})
	}
	if len(floors) == 0 {
		return floors, nil
	}
	payload, err := json.Marshal(floors)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, newestScopeFloorsQuery(),
		string(payload), thinstore.CursorTimestamp(now), thinstore.CursorTimestamp(now))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var pub, uri, rawAt string
		if err := rows.Scan(&pub, &uri, &rawAt); err != nil {
			return nil, err
		}
		at, err := time.Parse(time.RFC3339Nano, rawAt)
		if err != nil {
			return nil, err
		}
		if i, ok := index[pub]; ok {
			floors[i].createdAt, floors[i].EntryID = at, &uri
		}
	}
	return floors, rows.Err()
}

// applyReadFloors keeps any newer existing floor, upserts every floor and
// drops older unread overrides with a fixed number of statements.
func applyReadFloors(ctx context.Context, tx *sql.Tx, viewer string, floors []scopeFloor, now time.Time, generation int64) ([]thinstore.ReadWatermarkBoundary, error) {
	boundaries := make([]thinstore.ReadWatermarkBoundary, 0, len(floors))
	if len(floors) == 0 {
		return boundaries, nil
	}
	ids := make([]string, len(floors))
	for i, floor := range floors {
		ids[i] = floor.PublicationID
	}
	idJSON, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT publication_id, read_floor_at, read_floor_uri FROM appview_publication_read_floors
		WHERE viewer_did=? AND publication_id IN (SELECT value FROM json_each(?))`, viewer, string(idJSON))
	if err != nil {
		return nil, err
	}
	existing := map[string]thinstore.ReadWatermarkBoundary{}
	for rows.Next() {
		var pub, rawAt string
		var uri *string
		if err := rows.Scan(&pub, &rawAt, &uri); err != nil {
			rows.Close()
			return nil, err
		}
		at, err := time.Parse(time.RFC3339Nano, rawAt)
		if err != nil {
			rows.Close()
			return nil, err
		}
		existing[pub] = thinstore.ReadWatermarkBoundary{PublicationID: pub, CreatedAt: at, EntryID: uri}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	for i := range floors {
		boundary := thinstore.ReadWatermarkBoundary{PublicationID: floors[i].PublicationID, CreatedAt: floors[i].createdAt, EntryID: floors[i].EntryID}
		if prior, ok := existing[boundary.PublicationID]; ok && prior.IsAfter(boundary) {
			boundary = prior
		}
		floors[i].At = thinstore.CursorTimestamp(boundary.CreatedAt)
		floors[i].EntryID = boundary.EntryID
		if floors[i].Micros, err = sqlitedb.TimestampMicroseconds(floors[i].At); err != nil {
			return nil, err
		}
		boundaries = append(boundaries, boundary)
	}
	payload, err := json.Marshal(floors)
	if err != nil {
		return nil, err
	}
	updatedAt := thinstore.CursorTimestamp(now)
	nowMicros, err := sqlitedb.TimestampMicroseconds(updatedAt)
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO appview_publication_read_floors(viewer_did,publication_id,read_floor_at,read_floor_uri,generation,updated_at,read_floor_at_us)
		SELECT ?, json_extract(value,'$.pub'), json_extract(value,'$.at'), json_extract(value,'$.uri'), ?, ?, json_extract(value,'$.us')
		FROM json_each(?) WHERE true
		ON CONFLICT(viewer_did,publication_id) DO UPDATE SET read_floor_at=excluded.read_floor_at,
			read_floor_uri=excluded.read_floor_uri,generation=excluded.generation,updated_at=excluded.updated_at,read_floor_at_us=excluded.read_floor_at_us`,
		viewer, generation, updatedAt, string(payload)); err != nil {
		return nil, err
	}
	// Walk the viewer's (few) overrides by primary key rather than scanning scope content.
	if _, err := tx.ExecContext(ctx, `DELETE FROM appview_unread_overrides WHERE viewer_did = ? AND created_at_us <= ?
		AND EXISTS (SELECT 1 FROM content_items ci JOIN json_each(?) f
			ON ci.author_did = json_extract(f.value,'$.author')
			AND (json_extract(f.value,'$.sites') IS NULL
				OR ci.publication_site IN (SELECT value FROM json_each(json_extract(f.value,'$.sites'))))
			WHERE ci.uri = appview_unread_overrides.subject_uri
			AND (ci.created_at_us < json_extract(f.value,'$.us') OR (ci.created_at_us = json_extract(f.value,'$.us')
				AND (json_extract(f.value,'$.uri') IS NULL OR ci.uri <= json_extract(f.value,'$.uri')))))`,
		viewer, nowMicros, string(payload)); err != nil {
		return nil, err
	}
	// Counts are recomputed after commit; mark materialized counters stale like other read mutations.
	_, err = tx.ExecContext(ctx, `UPDATE appview_unread_counters SET dirty=1
		WHERE viewer_did=? AND publication_id IN (SELECT value FROM json_each(?))`, viewer, string(idJSON))
	return boundaries, err
}
