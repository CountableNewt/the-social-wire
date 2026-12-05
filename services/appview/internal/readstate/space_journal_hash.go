package readstate

import (
	"bytes"
	"crypto/sha256"
	"encoding/base32"
	"encoding/json"
	"slices"
	"strings"
)

func spaceJournalJSONValue(value any) (JSONValue, error) {
	data, err := marshalNoEscape(value)
	if err != nil {
		return JSONValue{}, err
	}
	if len(data) > DefaultMaximumBytes {
		return JSONValue{}, ErrSizeLimit
	}
	var result JSONValue
	if err = json.Unmarshal(data, &result); err != nil {
		return JSONValue{}, err
	}
	return result, nil
}
func spaceJournalCID(value any) (string, error) {
	input, err := spaceJournalJSONValue(value)
	if err != nil {
		return "", err
	}
	data, err := canonicalBytes(input)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	payload := append([]byte{1, 0x71, 0x12, 0x20}, sum[:]...)
	return "b" + strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(payload)), nil
}

// SpaceJournalActionKey binds immutable action IDs to both viewer and Space.
func SpaceJournalActionKey(scope SpaceJournalScope, actionID string) (string, error) {
	if err := validateSpaceJournalScope(scope); err != nil {
		return "", err
	}
	return spaceJournalCID([]any{"app.thesocialwire.space-read-state/action/v1", scope, actionID})
}

// SpaceJournalBaselineHash authenticates the normalized fragments and frozen
// source references. Fragment boundaries must match the TS baseline packer.
func SpaceJournalBaselineHash(baseline SpaceJournalBaseline) (string, error) {
	type ordered struct {
		operation Operation
		cid       string
	}
	operations := make([]ordered, 0, len(baseline.Operations))
	for _, operation := range baseline.Operations {
		cid, err := spaceJournalCID(operation)
		if err != nil {
			return "", err
		}
		operations = append(operations, ordered{operation, cid})
	}
	slices.SortFunc(operations, func(a, b ordered) int {
		if a.operation.Sequence < b.operation.Sequence {
			return -1
		}
		if a.operation.Sequence > b.operation.Sequence {
			return 1
		}
		return strings.Compare(a.cid, b.cid)
	})
	baseline.Operations = make([]Operation, 0, len(operations))
	for _, entry := range operations {
		baseline.Operations = append(baseline.Operations, entry.operation)
	}
	baseline.Sources = slices.Clone(baseline.Sources)
	slices.SortFunc(baseline.Sources, func(a, b Reference) int {
		if c := strings.Compare(a.URI, b.URI); c != 0 {
			return c
		}
		return strings.Compare(a.CID, b.CID)
	})
	if baseline.Sources == nil {
		baseline.Sources = []Reference{}
	}
	return spaceJournalCID(baseline)
}
func uniqueSortedJournalStrings(values []string) []string {
	values = slices.Clone(values)
	slices.Sort(values)
	return slices.Compact(values)
}

// spaceJournalIntentHash matches originalIntentHash in the shared TS package.
func spaceJournalIntentHash(parts []Operation) (string, error) {
	if len(parts) == 0 {
		return "", ErrInvalidRecord
	}
	first := parts[0]
	base := map[string]any{"actionId": first.ActionID, "state": first.State, "actedAt": first.ActedAt, "selection": first.Selection}
	if first.Calendar != nil {
		base["calendar"] = first.Calendar
	}
	var uris []string
	boundaries := map[string]JSONValue{}
	for _, part := range parts {
		if part.ActionID != first.ActionID || part.State != first.State || part.ActedAt != first.ActedAt || part.Selection != first.Selection || !calendarEqual(part.Calendar, first.Calendar) {
			return "", ErrConflictingSequence
		}
		uris = append(uris, part.SubjectURIs...)
		for _, boundary := range part.Boundaries {
			boundary.Scope.PublicationSiteKeys = uniqueSortedJournalStrings(boundary.Scope.PublicationSiteKeys)
			value, err := spaceJournalJSONValue(boundary)
			if err != nil {
				return "", err
			}
			encoded, err := canonicalBytes(value)
			if err != nil {
				return "", err
			}
			boundaries[string(encoded)] = value
		}
	}
	if first.Selection == SelectionExact {
		unique := uniqueSortedJournalStrings(uris)
		if len(unique) != len(uris) {
			return "", ErrInvalidRecord
		}
		base["subjectUris"] = unique
	} else {
		keys := make([]string, 0, len(boundaries))
		for key := range boundaries {
			keys = append(keys, key)
		}
		slices.SortFunc(keys, func(a, b string) int { return bytes.Compare([]byte(a), []byte(b)) })
		ordered := make([]JSONValue, 0, len(keys))
		for _, key := range keys {
			ordered = append(ordered, boundaries[key])
		}
		base["boundaries"] = ordered
	}
	value, err := spaceJournalJSONValue([]any{"app.thesocialwire.read-state/original-intent/v2", base})
	if err != nil {
		return "", err
	}
	return canonicalHash(value)
}

// SpaceJournalBaselineMatchesProjection compares frozen legacy state without
// depending on chunk/fragment packing. The caller separately binds Sources to
// the CID-verified migration marker.
func SpaceJournalBaselineMatchesProjection(baseline SpaceJournalBaseline, projection *Projection) (bool, error) {
	if projection == nil || baseline.LastSequence != projection.LastSequence {
		return false, nil
	}
	grouped := func(operations []Operation) (map[string][]Operation, error) {
		groups := map[string][]Operation{}
		for _, operation := range operations {
			if err := ValidateOperation(operation); err != nil {
				return nil, err
			}
			parts := groups[operation.ActionID]
			if len(parts) > 0 && parts[0].Sequence != operation.Sequence {
				return nil, ErrConflictingSequence
			}
			groups[operation.ActionID] = append(parts, operation)
		}
		return groups, nil
	}
	left, err := grouped(baseline.Operations)
	if err != nil {
		return false, err
	}
	right, err := grouped(projection.Operations)
	if err != nil {
		return false, err
	}
	if len(left) != len(right) {
		return false, nil
	}
	for action, parts := range left {
		other, ok := right[action]
		if !ok || parts[0].Sequence != other[0].Sequence {
			return false, nil
		}
		a, err := spaceJournalIntentHash(parts)
		if err != nil {
			return false, err
		}
		b, err := spaceJournalIntentHash(other)
		if err != nil {
			return false, err
		}
		if a != b {
			return false, nil
		}
	}
	return true, nil
}

// SpaceJournalCommitDigest is the CID of the sorted commit reference set,
// matching LoadedSpaceReadStateJournal.digest in the shared TS package.
func SpaceJournalCommitDigest(references []Reference) (string, error) {
	references = slices.Clone(references)
	if references == nil {
		references = []Reference{}
	}
	slices.SortFunc(references, func(a, b Reference) int { return strings.Compare(a.URI, b.URI) })
	for index := 1; index < len(references); index++ {
		if references[index-1].URI == references[index].URI {
			return "", ErrInvalidReference
		}
	}
	return spaceJournalCID(references)
}
