package readstate

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

type journalFixture struct {
	Scope   SpaceJournalScope `json:"scope"`
	Records []struct {
		URI   string          `json:"uri"`
		CID   string          `json:"cid"`
		Value json.RawMessage `json:"value"`
	} `json:"records"`
	Expected struct {
		Digest       string   `json:"digest"`
		LastSequence int64    `json:"lastSequence"`
		MaxLamport   int64    `json:"maxLamport"`
		ActionIDs    []string `json:"actionIds"`
		Subjects     []struct {
			Subject struct {
				URI             string `json:"uri"`
				AuthorDID       string `json:"authorDid"`
				CreatedAt       string `json:"createdAt"`
				PublicationSite string `json:"publicationSite"`
			} `json:"subject"`
			Resolution struct {
				IsRead   bool    `json:"isRead"`
				Sequence int64   `json:"sequence"`
				ActionID *string `json:"actionId"`
				ReadAt   *string `json:"readAt"`
			} `json:"resolution"`
		} `json:"subjects"`
	} `json:"expected"`
}

type journalTestRepository struct {
	records        []FetchedRecord
	pageSize       int
	reverse        bool
	repeatedCursor bool
	shardCursors   map[string]bool
}

func (r *journalTestRepository) ListRecords(_ context.Context, collection, cursor string) (SpaceJournalPage, error) {
	if r.shardCursors != nil && collection == SpaceJournalShardCollection {
		if r.shardCursors[cursor] {
			return SpaceJournalPage{}, errors.New("already fetched shard page")
		}
		r.shardCursors[cursor] = true
	}
	if r.repeatedCursor {
		return SpaceJournalPage{Cursor: "again"}, nil
	}
	records := []FetchedRecord{}
	for _, record := range r.records {
		if strings.Contains(record.URI, "/"+collection+"/") {
			records = append(records, record)
		}
	}
	if r.reverse {
		slices.Reverse(records)
	}
	offset := 0
	if cursor != "" {
		for index, record := range records {
			if record.URI == cursor {
				offset = index + 1
				break
			}
		}
	}
	end := len(records)
	if r.pageSize > 0 {
		end = min(end, offset+r.pageSize)
	}
	page := SpaceJournalPage{Records: records[offset:end]}
	if end < len(records) {
		page.Cursor = records[end-1].URI
	}
	return page, nil
}
func fixtureJournal(t *testing.T) (journalFixture, *journalTestRepository) {
	t.Helper()
	data, err := os.ReadFile("../../../../packages/read-state/fixtures/space-journal.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture journalFixture
	if err = json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	repository := &journalTestRepository{pageSize: 2}
	for _, record := range fixture.Records {
		repository.records = append(repository.records, FetchedRecord{URI: record.URI, CID: record.CID, JSON: record.Value})
	}
	return fixture, repository
}
func TestSpaceJournalPairedTSFixture(t *testing.T) {
	fixture, repo := fixtureJournal(t)
	for _, reverse := range []bool{false, true} {
		repo.reverse = reverse
		loaded, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{})
		if err != nil {
			t.Fatal(err)
		}
		if loaded.Projection.LastSequence != fixture.Expected.LastSequence || loaded.MaxLamport != fixture.Expected.MaxLamport {
			t.Fatalf("unexpected sequence/order: %+v", loaded)
		}
		ids := []string{}
		for _, action := range loaded.Actions {
			ids = append(ids, action.Parts[0].ActionID)
		}
		if !reflect.DeepEqual(ids, fixture.Expected.ActionIDs) {
			t.Fatalf("actions %v", ids)
		}
		digest, err := SpaceJournalCommitDigest(loaded.CommitReferences)
		if err != nil {
			t.Fatal(err)
		}
		if digest != fixture.Expected.Digest {
			t.Fatalf("TS/Go digest mismatch: %s != %s", digest, fixture.Expected.Digest)
		}
		for _, test := range fixture.Expected.Subjects {
			created, err := ParseDate(test.Subject.CreatedAt)
			if err != nil {
				t.Fatal(err)
			}
			got := loaded.Projection.Resolve(Subject{URI: test.Subject.URI, AuthorDID: test.Subject.AuthorDID, CreatedAt: created, PublicationSite: &test.Subject.PublicationSite})
			if got.IsRead != test.Resolution.IsRead || got.Sequence != test.Resolution.Sequence || !reflect.DeepEqual(got.ActionID, test.Resolution.ActionID) || !reflect.DeepEqual(got.ReadAt, test.Resolution.ReadAt) {
				t.Fatalf("resolution mismatch for %s: %+v", test.Subject.URI, got)
			}
		}
	}
}
func TestSpaceJournalReadsEachReferencedShardPageOnce(t *testing.T) {
	fixture, repo := fixtureJournal(t)
	repo.pageSize = 1
	repo.reverse = true
	repo.shardCursors = map[string]bool{}
	loaded, err := LoadSpaceJournal(t.Context(), fixture.Scope, repo, LoadLimits{})
	if err != nil {
		t.Fatal(err)
	}
	if len(repo.shardCursors) < 2 || loaded.Projection.LastSequence != fixture.Expected.LastSequence {
		t.Fatal("did not verify a multi-page journal")
	}
}
func TestSpaceJournalRejectsMissingOrTamperedRecords(t *testing.T) {
	for _, mode := range []string{"missing", "tampered", "scope", "index", "incomplete", "foreign-uri", "unknown-field"} {
		t.Run(mode, func(t *testing.T) {
			fixture, repo := fixtureJournal(t)
			index := slices.IndexFunc(repo.records, func(record FetchedRecord) bool {
				return strings.Contains(record.URI, "/"+SpaceJournalShardCollection+"/") && !strings.Contains(record.URI, "/baseline-")
			})
			if mode == "missing" {
				repo.records = append(repo.records[:index], repo.records[index+1:]...)
			} else {
				record := &repo.records[index]
				var value map[string]any
				if err := json.Unmarshal(record.JSON, &value); err != nil {
					t.Fatal(err)
				}
				switch mode {
				case "tampered":
					value["index"] = 100
				case "scope":
					value["scope"].(map[string]any)["viewerDid"] = "did:plc:mallory"
				case "index":
					value["index"] = 100
				case "incomplete":
					value["parts"] = []any{}
				case "foreign-uri":
					record.URI = strings.Replace(record.URI, fixture.Scope.ViewerDID, "did:plc:mallory", 1)
				case "unknown-field":
					value["parts"].([]any)[0].(map[string]any)["futureSemantics"] = true
				}
				raw, err := marshalNoEscape(value)
				if err != nil {
					t.Fatal(err)
				}
				record.JSON = raw
				if mode != "tampered" && mode != "foreign-uri" {
					cid, err := spaceJournalCID(value)
					if err != nil {
						t.Fatal(err)
					}
					record.CID = cid
					// Update authentic commit references as well to exercise payload validators.
					for i := range repo.records {
						if strings.Contains(repo.records[i].URI, "/"+SpaceJournalCollection+"/") {
							var commit map[string]any
							_ = json.Unmarshal(repo.records[i].JSON, &commit)
							changed := false
							for _, ref := range commit["shards"].([]any) {
								r := ref.(map[string]any)
								if r["uri"] == record.URI {
									r["cid"] = cid
									changed = true
								}
							}
							if changed {
								repo.records[i].JSON, _ = marshalNoEscape(commit)
								repo.records[i].CID, _ = spaceJournalCID(commit)
							}
						}
					}
				}
			}
			if _, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{}); err == nil {
				t.Fatal("accepted invalid journal")
			}
		})
	}
}
func TestSpaceJournalBoundsAndCancellation(t *testing.T) {
	fixture, repo := fixtureJournal(t)
	if _, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{MaximumChunks: 1}); !errors.Is(err, ErrSizeLimit) {
		t.Fatalf("record bound: %v", err)
	}
	if _, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{MaximumBytes: 1}); !errors.Is(err, ErrSizeLimit) {
		t.Fatalf("byte bound: %v", err)
	}
	repo.repeatedCursor = true
	if _, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{}); !errors.Is(err, ErrInvalidReference) {
		t.Fatalf("cursor bound: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := LoadSpaceJournal(ctx, fixture.Scope, repo, LoadLimits{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancellation: %v", err)
	}
}
func TestSpaceJournalBaselineParityIgnoresFragmentPacking(t *testing.T) {
	fixture, repo := fixtureJournal(t)
	loaded, err := LoadSpaceJournal(context.Background(), fixture.Scope, repo, LoadLimits{})
	if err != nil {
		t.Fatal(err)
	}
	baseline := *loaded.Baseline
	baseline.Operations = append(baseline.Operations, NewExactOperation("legacy", 3, StateRead, baseline.Operations[0].ActedAt, []string{"at://article/c"}, nil))
	merged := baseline.Operations[0]
	merged.SubjectURIs = []string{"at://article/b", "at://article/c"}
	source, err := NewProjection([]Operation{merged}, baseline.LastSequence, ProjectionSource{ProtocolVersion: 2})
	if err != nil {
		t.Fatal(err)
	}
	equal, err := SpaceJournalBaselineMatchesProjection(baseline, source)
	if err != nil || !equal {
		t.Fatalf("parity %v %v", equal, err)
	}
	for index := range baseline.Operations {
		baseline.Operations[index].State = StateUnread
	}
	equal, err = SpaceJournalBaselineMatchesProjection(baseline, source)
	if err != nil || equal {
		t.Fatalf("changed state parity %v %v", equal, err)
	}
}
