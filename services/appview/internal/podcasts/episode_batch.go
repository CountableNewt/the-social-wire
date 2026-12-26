package podcasts

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
)

// Limit each write to 600 bind parameters and split large episode bodies
// separately. A single oversized episode still gets its own statement.
const (
	episodeBatchRows  = 100
	episodeBatchBytes = 512 << 10
)

// Refreshes offer every episode in a feed again. Rewriting unchanged rows and
// their indexes on each poll multiplied billed row writes.
const episodeUpsertConflict = ` ON CONFLICT(id) DO UPDATE SET
	episode_json=excluded.episode_json,published_at=excluded.published_at,updated_at=excluded.updated_at
	WHERE (podcast_catalog_episodes.episode_json,podcast_catalog_episodes.published_at)
		IS NOT (excluded.episode_json,excluded.published_at)`

type episodeTransaction interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// Each batch sees earlier writes in the same show transaction. Within a batch,
// update the identity map in feed order so repeated GUIDs inherit the same
// canonical ID, protocol source and chapters as sequential inserts.
func savePublicEpisodes(ctx context.Context, tx episodeTransaction, showID string, episodes []Episode, now float64, newShow bool) error {
	// A new show cannot have prior episodes. Carry GUIDs between batches
	// locally instead of querying the remote database under a write lock.
	var seen map[string]Episode
	if newShow {
		seen = make(map[string]Episode)
	}
	for len(episodes) > 0 {
		n, keyBytes := 0, 0
		for n < len(episodes) && n < episodeBatchRows {
			keyBytes += len(episodes[n].ID) + len(stringPtr(episodes[n].Guid))
			if n > 0 && keyBytes > episodeBatchBytes {
				break
			}
			n++
		}
		prior := seen
		if !newShow {
			var err error
			prior, err = episodesByGUID(ctx, tx, showID, episodes[:n])
			if err != nil {
				return err
			}
		}
		if err := saveEpisodeBatch(ctx, tx, showID, episodes[:n], now, prior); err != nil {
			return err
		}
		episodes = episodes[n:]
	}
	return nil
}

func saveEpisodeBatch(ctx context.Context, tx episodeTransaction, showID string, episodes []Episode, now float64, prior map[string]Episode) error {
	var aliases, values []any
	size := 0
	flush := func() error {
		if len(values) == 0 {
			return nil
		}
		query := `INSERT INTO podcast_catalog_episodes(id,show_id,guid,episode_json,published_at,updated_at) VALUES ` +
			strings.TrimSuffix(strings.Repeat("(?,?,?,?,?,?),", len(values)/6), ",") +
			episodeUpsertConflict
		_, err := tx.ExecContext(ctx, query, values...)
		values = nil
		size = 0
		return err
	}
	for i := range episodes {
		item := &episodes[i]
		item.ShowID = showID
		if guid := stringPtr(item.Guid); guid != "" {
			if previous, found := prior[guid]; found {
				if item.SourceURI == nil {
					item.SourceURI = previous.SourceURI
				}
				if len(item.Chapters) == 0 && stringPtr(item.ChapterSourceURL) == stringPtr(previous.ChapterSourceURL) {
					item.Chapters = previous.Chapters
				}
				if previous.ID != item.ID {
					aliases = append(aliases, item.ID, previous.ID)
					item.ID = previous.ID
				}
			}
			prior[guid] = *item
		}
		data, err := json.Marshal(item)
		if err != nil {
			return err
		}
		rowBytes := len(data) + len(item.ID) + len(showID) + len(stringPtr(item.Guid))
		if size+rowBytes > episodeBatchBytes {
			if err := flush(); err != nil {
				return err
			}
		}
		values = append(values, item.ID, showID, nullable(item.Guid), string(data), episodeTime(item.PublishedAt), now)
		size += rowBytes
	}
	if err := flush(); err != nil {
		return err
	}
	if len(aliases) > 0 {
		_, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO podcast_catalog_aliases(alias,canonical_id,entity_kind) VALUES `+
			strings.TrimSuffix(strings.Repeat("(?,?,'episode'),", len(aliases)/2), ","), aliases...)
		return err
	}
	return nil
}

func episodesByGUID(ctx context.Context, tx episodeTransaction, showID string, episodes []Episode) (map[string]Episode, error) {
	prior := make(map[string]Episode, len(episodes))
	args := []any{showID}
	for _, item := range episodes {
		if guid := stringPtr(item.Guid); guid != "" {
			args = append(args, guid)
		}
	}
	if len(args) == 1 {
		return prior, nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT guid,id,episode_json FROM podcast_catalog_episodes WHERE show_id=? AND guid IN (`+
		strings.TrimSuffix(strings.Repeat("?,", len(args)-1), ",")+")", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var guid, id, raw string
		if err := rows.Scan(&guid, &id, &raw); err != nil {
			return nil, err
		}
		var episode Episode
		if err := json.Unmarshal([]byte(raw), &episode); err != nil {
			return nil, err
		}
		episode.ID = id
		prior[guid] = episode
	}
	return prior, rows.Err()
}
