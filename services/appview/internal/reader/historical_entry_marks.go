package reader

import (
	"context"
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
