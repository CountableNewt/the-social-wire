package readstate

import (
	"context"
	"slices"
	"strconv"
	"strings"
)

// LoadSpaceJournal verifies the complete journal before exposing state. Orphan
// shards are harmless; missing committed shards reject the entire rebuild.
func LoadSpaceJournal(ctx context.Context, scope SpaceJournalScope, repository SpaceJournalRepository, limits LoadLimits) (*LoadedSpaceJournal, error) {
	if err := validateSpaceJournalScope(scope); err != nil {
		return nil, err
	}
	limits = limits.normalized()
	if limits.MaximumChunks < 1 || limits.MaximumBytes < 1 {
		return nil, ErrSizeLimit
	}
	// The authenticated caller owns the confirmation deadline; the same context
	// also bounds each PDS page and the final projection installation.
	loaded := &LoadedSpaceJournal{Actions: []SpaceJournalAction{}, CommitReferences: []Reference{}}
	bound := func(record FetchedRecord) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		loaded.RecordCount++
		loaded.RecordBytes += len(record.JSON)
		if loaded.RecordCount > limits.MaximumChunks || loaded.RecordBytes > limits.MaximumBytes {
			return ErrSizeLimit
		}
		return nil
	}
	type entry struct {
		key    string
		commit spaceJournalCommit
	}
	entries := []entry{}
	seenRecords, cursors := map[string]bool{}, map[string]bool{}
	cursor := ""
	for pages := 0; ; pages++ {
		if pages >= limits.MaximumChunks {
			return nil, ErrSizeLimit
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		page, err := repository.ListRecords(ctx, SpaceJournalCollection, cursor)
		if err != nil {
			return nil, err
		}
		if len(page.Cursor) > 4096 {
			return nil, ErrInvalidRecord
		}
		for _, record := range page.Records {
			if seenRecords[record.URI] {
				return nil, ErrInvalidReference
			}
			seenRecords[record.URI] = true
			if err := bound(record); err != nil {
				return nil, err
			}
			key := record.URI[strings.LastIndex(record.URI, "/")+1:]
			if err := verifySpaceJournalRecord(record, scope, SpaceJournalCollection, key, ""); err != nil {
				return nil, err
			}
			commit, err := decodeSpaceJournalCommit(record.JSON, scope)
			if err != nil {
				return nil, err
			}
			expected := "baseline"
			if commit.kind == "action" {
				if expected, err = SpaceJournalActionKey(scope, commit.actionID); err != nil {
					return nil, err
				}
			}
			if key != expected {
				return nil, ErrInvalidReference
			}
			entries = append(entries, entry{key, commit})
			loaded.CommitReferences = append(loaded.CommitReferences, Reference{URI: record.URI, CID: record.CID})
		}
		cursor = page.Cursor
		if cursor == "" {
			break
		}
		if cursors[cursor] {
			return nil, ErrInvalidReference
		}
		cursors[cursor] = true
	}
	// List the referenced shards in one pass. The private repository exposes
	// authenticated pages, so individual lookups can repeatedly scan the same
	// prefix when a journal spans many pages.
	wanted := make(map[string]bool)
	for _, entry := range entries {
		for i, ref := range entry.commit.shards {
			rkey := entry.key + "-" + strconv.Itoa(i)
			uri, err := SpaceJournalRecordURI(scope, SpaceJournalShardCollection, rkey)
			if err != nil || ref.URI != uri {
				return nil, ErrInvalidReference
			}
			wanted[uri] = true
			if len(wanted) > limits.MaximumChunks-loaded.RecordCount {
				return nil, ErrSizeLimit
			}
		}
	}
	shards := make(map[string]FetchedRecord, len(wanted))
	cursor, cursors = "", map[string]bool{}
	for pages := 0; len(shards) < len(wanted); pages++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if pages >= limits.MaximumChunks {
			return nil, ErrSizeLimit
		}
		page, err := repository.ListRecords(ctx, SpaceJournalShardCollection, cursor)
		if err != nil {
			return nil, err
		}
		for _, record := range page.Records {
			if !wanted[record.URI] {
				continue
			}
			if _, seen := shards[record.URI]; seen {
				return nil, ErrInvalidReference
			}
			if err := bound(record); err != nil {
				return nil, err
			}
			shards[record.URI] = record
		}
		cursor = page.Cursor
		if cursor == "" {
			if len(shards) < len(wanted) {
				return nil, ErrIncompleteGeneration
			}
			break
		}
		if len(cursor) > 4096 || cursors[cursor] {
			return nil, ErrInvalidReference
		}
		cursors[cursor] = true
	}
	for _, entry := range entries {
		commit := entry.commit
		operations := []Operation{}
		for index, reference := range commit.shards {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			rkey := entry.key + "-" + strconv.Itoa(index)
			record := shards[reference.URI]
			if err := verifySpaceJournalRecord(record, scope, SpaceJournalShardCollection, rkey, reference.CID); err != nil {
				return nil, err
			}
			shard, err := decodeSpaceJournalShard(record.JSON, scope)
			if err != nil {
				return nil, err
			}
			if shard.kind != commit.kind || shard.ownerKey != entry.key || shard.index != index {
				return nil, ErrInvalidRecord
			}
			operations = append(operations, shard.operations...)
		}
		if commit.kind == "baseline" {
			if loaded.Baseline != nil || len(operations) != commit.itemCount {
				return nil, ErrInvalidRecord
			}
			baseline := &SpaceJournalBaseline{Operations: operations, LastSequence: commit.lastSequence, Sources: commit.sources}
			if _, err := NewProjection(operations, baseline.LastSequence, ProjectionSource{ProtocolVersion: 2}); err != nil {
				return nil, err
			}
			hash, err := SpaceJournalBaselineHash(*baseline)
			if err != nil {
				return nil, err
			}
			if hash != commit.payloadHash {
				return nil, ErrInvalidReference
			}
			loaded.Baseline = baseline
		} else {
			if len(operations) == 0 {
				return nil, ErrInvalidRecord
			}
			count := 0
			for _, operation := range operations {
				if operation.ActionID != commit.actionID {
					return nil, ErrInvalidRecord
				}
				count += len(operation.SubjectURIs) + len(operation.Boundaries)
			}
			if count != commit.itemCount {
				return nil, ErrInvalidRecord
			}
			hash, err := spaceJournalIntentHash(operations)
			if err != nil {
				return nil, err
			}
			if hash != commit.payloadHash {
				return nil, ErrInvalidReference
			}
			loaded.Actions = append(loaded.Actions, SpaceJournalAction{Parts: operations, Order: commit.order})
		}
	}
	if len(loaded.Actions) > 0 && loaded.Baseline == nil {
		return nil, ErrIncompleteGeneration
	}
	slices.SortFunc(loaded.Actions, func(a, b SpaceJournalAction) int {
		if a.Order.Lamport < b.Order.Lamport {
			return -1
		}
		if a.Order.Lamport > b.Order.Lamport {
			return 1
		}
		if c := strings.Compare(a.Order.DeviceID, b.Order.DeviceID); c != 0 {
			return c
		}
		if a.Order.Counter < b.Order.Counter {
			return -1
		}
		if a.Order.Counter > b.Order.Counter {
			return 1
		}
		return 0
	})
	operations := []Operation{}
	var lastSequence int64
	baselineActions := map[string]bool{}
	if loaded.Baseline != nil {
		operations = append(operations, loaded.Baseline.Operations...)
		lastSequence = loaded.Baseline.LastSequence
		for _, op := range operations {
			baselineActions[op.ActionID] = true
		}
	}
	devices := map[string]SpaceJournalOrder{}
	for _, action := range loaded.Actions {
		if baselineActions[action.Parts[0].ActionID] {
			return nil, ErrInvalidRecord
		}
		if prev, ok := devices[action.Order.DeviceID]; ok && (prev.Counter >= action.Order.Counter || prev.Lamport >= action.Order.Lamport) {
			return nil, ErrConflictingSequence
		}
		devices[action.Order.DeviceID] = action.Order
		loaded.MaxLamport = max(loaded.MaxLamport, action.Order.Lamport)
		lastSequence++
		if lastSequence > MaximumSequence {
			return nil, ErrSizeLimit
		}
		for _, op := range action.Parts {
			op.Sequence = lastSequence
			operations = append(operations, op)
		}
	}
	projection, err := NewProjection(operations, lastSequence, ProjectionSource{ProtocolVersion: 2, DisallowRepacking: true, ChunkCount: loaded.RecordCount, Bytes: loaded.RecordBytes})
	if err != nil {
		return nil, err
	}
	loaded.Projection = projection
	slices.SortFunc(loaded.CommitReferences, func(a, b Reference) int { return strings.Compare(a.URI, b.URI) })
	return loaded, nil
}
