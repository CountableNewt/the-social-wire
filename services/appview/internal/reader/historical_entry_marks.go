package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/CountableNewt/the-social-wire/services/appview/internal/readstate"
)

// The original per-entry records predate journal operations. Older writers
// recorded the first read time, including under noncanonical record keys.
func historicalEntryMarks(ctx context.Context, viewer string, repository readstate.SpaceJournalRepository) (map[string]string, error) {
	marks := make(map[string]string)
	for _, collection := range []string{"app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState"} {
		prefix := "at:space/" + viewer + "/app.thesocialwire.personal/self/" + viewer + "/" + collection + "/"
		cursor := ""
		seen := map[string]bool{}
		for pages := 0; ; pages++ {
			if pages >= 4096 {
				return nil, invalidGeneration()
			}
			page, err := repository.ListRecords(ctx, collection, cursor)
			if err != nil {
				return nil, err
			}
			for _, row := range page.Records {
				var value struct {
					Type       string `json:"$type"`
					SubjectURI string `json:"subjectUri"`
					ReadAt     string `json:"readAt"`
				}
				key, ok := strings.CutPrefix(row.URI, prefix)
				if !ok || key == "" || strings.Contains(key, "/") || readstate.VerifyRecordCID(row.JSON, row.CID) != nil ||
					json.Unmarshal(row.JSON, &value) != nil || value.Type != collection {
					return nil, invalidGeneration()
				}
				subject := strings.TrimSpace(value.SubjectURI)
				stamp, err := readstate.ParseDate(value.ReadAt)
				if err != nil || subject == "" || len(subject) > 2048 {
					return nil, invalidGeneration()
				}
				// A fixed-width UTC timestamp makes lexical order chronological.
				at := stamp.UTC().Format("2006-01-02T15:04:05.000000000Z")
				if existing := marks[subject]; existing == "" || at < existing {
					marks[subject] = at
				}
			}
			if page.Cursor == "" {
				break
			}
			if seen[page.Cursor] {
				return nil, invalidGeneration()
			}
			seen[page.Cursor] = true
			cursor = page.Cursor
		}
	}
	return marks, nil
}

// The journal digest excludes historical records. Check them separately before
// reusing a ready projection. A journal action always outranks a first read.
func historicalMarksInstalled(ctx context.Context, tx *sql.Tx, viewer string, marks map[string]string) (bool, error) {
	batch := make(map[string]string)
	check := func() (bool, error) {
		data, err := json.Marshal(batch)
		if err != nil {
			return false, err
		}
		var installed bool
		err = tx.QueryRowContext(ctx, `SELECT NOT EXISTS (
 SELECT 1 FROM json_each(?1) m LEFT JOIN appview_pds_read_state_exact e
 ON e.viewer_did=?2 AND e.subject_uri=m.key
 WHERE e.subject_uri IS NULL OR (e.sequence=0 AND e.acted_at>m.value))`, string(data), viewer).Scan(&installed)
		return installed, err
	}
	for subject, stamp := range marks {
		batch[subject] = stamp
		if len(batch) == 512 {
			if ok, err := check(); err != nil || !ok {
				return ok, err
			}
			clear(batch)
		}
	}
	if len(batch) == 0 {
		return true, nil
	}
	return check()
}
