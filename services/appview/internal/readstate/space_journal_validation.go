package readstate

import (
	"encoding/json"
	"regexp"
	"strings"
)

var spaceJournalDID = regexp.MustCompile(`^did:[a-z]+:[^\s/?#]+$`)
var spaceJournalURI = regexp.MustCompile(`^at:space/did:[a-z]+:[^\s/?#]+/[a-zA-Z][a-zA-Z0-9.-]+/[a-zA-Z0-9._~:-]+$`)
var spaceJournalDevice = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
var spaceJournalKey = regexp.MustCompile(`^[a-zA-Z0-9._~:-]{1,512}$`)

func validateSpaceJournalScope(scope SpaceJournalScope) error {
	if !spaceJournalDID.MatchString(scope.ViewerDID) || len(scope.ViewerDID) > 2048 ||
		!spaceJournalURI.MatchString(scope.SpaceURI) || len(scope.SpaceURI) > 4096 {
		return ErrInvalidRecord
	}
	return nil
}

// SpaceJournalRecordURI returns the canonical URI used by Space data XRPC.
func SpaceJournalRecordURI(scope SpaceJournalScope, collection, rkey string) (string, error) {
	if err := validateSpaceJournalScope(scope); err != nil {
		return "", err
	}
	if !spaceJournalKey.MatchString(rkey) || rkey == "." || rkey == ".." {
		return "", ErrInvalidReference
	}
	return scope.SpaceURI + "/" + scope.ViewerDID + "/" + collection + "/" + rkey, nil
}

func verifySpaceJournalRecord(record FetchedRecord, scope SpaceJournalScope, collection, rkey, expectedCID string) error {
	uri, err := SpaceJournalRecordURI(scope, collection, rkey)
	if err != nil {
		return err
	}
	if record.URI != uri || (expectedCID != "" && record.CID != expectedCID) {
		return ErrInvalidReference
	}
	return VerifyRecordCID(record.JSON, record.CID)
}

func decodeSpaceJournalScope(raw json.RawMessage, expected SpaceJournalScope) error {
	value, err := parseObject(raw)
	if err != nil {
		return err
	}
	if !value.onlyKeys("viewerDid", "spaceUri") {
		return ErrInvalidRecord
	}
	did, err := value.str("viewerDid")
	if err != nil {
		return err
	}
	uri, err := value.str("spaceUri")
	if err != nil {
		return err
	}
	if did != expected.ViewerDID || uri != expected.SpaceURI {
		return ErrInvalidRecord
	}
	return validateSpaceJournalScope(expected)
}

func decodeSpaceJournalOrder(raw json.RawMessage) (SpaceJournalOrder, error) {
	value, err := parseObject(raw)
	if err != nil {
		return SpaceJournalOrder{}, err
	}
	if !value.onlyKeys("lamport", "deviceId", "counter") {
		return SpaceJournalOrder{}, ErrInvalidRecord
	}
	var order SpaceJournalOrder
	if order.Lamport, err = value.int64("lamport"); err != nil {
		return order, err
	}
	if order.Counter, err = value.int64("counter"); err != nil {
		return order, err
	}
	if order.DeviceID, err = value.str("deviceId"); err != nil {
		return order, err
	}
	if order.Lamport < 1 || order.Lamport > MaximumSequence || order.Counter < 1 || order.Counter > MaximumSequence || !spaceJournalDevice.MatchString(order.DeviceID) {
		return order, ErrInvalidRecord
	}
	return order, nil
}

func journalReferences(value object, key string) ([]Reference, error) {
	items, err := value.array(key)
	if err != nil {
		return nil, err
	}
	if len(items) > DefaultMaximumChunks {
		return nil, ErrSizeLimit
	}
	result := make([]Reference, 0, len(items))
	for _, raw := range items {
		item, err := parseObject(raw)
		if err != nil {
			return nil, err
		}
		if !item.onlyKeys("uri", "cid") {
			return nil, ErrInvalidRecord
		}
		uri, err := item.str("uri")
		if err != nil {
			return nil, err
		}
		cid, err := item.str("cid")
		if err != nil {
			return nil, err
		}
		if len(cid) == 0 || len(cid) > 256 {
			return nil, ErrInvalidRecord
		}
		result = append(result, Reference{URI: uri, CID: cid})
	}
	return result, nil
}

func decodeSpaceJournalCommit(data []byte, scope SpaceJournalScope) (spaceJournalCommit, error) {
	var result spaceJournalCommit
	value, err := parseObject(data)
	if err != nil {
		return result, err
	}
	typeName, err := value.str("$type")
	if err != nil {
		return result, err
	}
	version, err := value.int("version")
	if err != nil {
		return result, err
	}
	if typeName != SpaceJournalCollection || version != 1 {
		return result, ErrInvalidRecord
	}
	if err = decodeSpaceJournalScope(value["scope"], scope); err != nil {
		return result, err
	}
	result.scope = scope
	if result.kind, err = value.str("kind"); err != nil {
		return result, err
	}
	if result.payloadHash, err = value.str("payloadHash"); err != nil {
		return result, err
	}
	if len(result.payloadHash) == 0 || len(result.payloadHash) > 256 {
		return result, ErrInvalidRecord
	}
	if result.itemCount, err = value.int("itemCount"); err != nil {
		return result, err
	}
	if result.itemCount < 0 || result.itemCount > 1_000_000 {
		return result, ErrInvalidRecord
	}
	if result.shards, err = journalReferences(value, "shards"); err != nil {
		return result, err
	}
	allowed := []string{"$type", "version", "scope", "kind", "payloadHash", "shards", "itemCount"}
	switch result.kind {
	case "action":
		allowed = append(allowed, "actionId", "order")
		if result.actionID, err = value.str("actionId"); err != nil {
			return result, err
		}
		if len(result.actionID) == 0 || len(result.actionID) > 128 || result.itemCount == 0 || len(result.shards) == 0 {
			return result, ErrInvalidRecord
		}
		if result.order, err = decodeSpaceJournalOrder(value["order"]); err != nil {
			return result, err
		}
	case "baseline":
		allowed = append(allowed, "lastSequence", "sources")
		if result.lastSequence, err = value.int64("lastSequence"); err != nil {
			return result, err
		}
		if result.lastSequence < 0 || result.lastSequence > MaximumSequence {
			return result, ErrInvalidRecord
		}
		if result.sources, err = journalReferences(value, "sources"); err != nil {
			return result, err
		}
		for _, reference := range result.sources {
			if !strings.HasPrefix(reference.URI, "at://"+scope.ViewerDID+"/") {
				return result, ErrInvalidReference
			}
		}
	default:
		return result, ErrInvalidRecord
	}
	if !value.onlyKeys(allowed...) {
		return result, ErrInvalidRecord
	}
	seen := map[string]bool{}
	for _, reference := range result.shards {
		if seen[reference.URI] || !strings.HasPrefix(reference.URI, scope.SpaceURI+"/"+scope.ViewerDID+"/"+SpaceJournalShardCollection+"/") {
			return result, ErrInvalidReference
		}
		seen[reference.URI] = true
	}
	return result, nil
}

func decodeSpaceJournalShard(data []byte, scope SpaceJournalScope) (spaceJournalShard, error) {
	var result spaceJournalShard
	value, err := parseObject(data)
	if err != nil {
		return result, err
	}
	typeName, err := value.str("$type")
	if err != nil {
		return result, err
	}
	version, err := value.int("version")
	if err != nil {
		return result, err
	}
	if typeName != SpaceJournalShardCollection || version != 1 {
		return result, ErrInvalidRecord
	}
	if err = decodeSpaceJournalScope(value["scope"], scope); err != nil {
		return result, err
	}
	if result.kind, err = value.str("kind"); err != nil {
		return result, err
	}
	if result.ownerKey, err = value.str("ownerKey"); err != nil {
		return result, err
	}
	if len(result.ownerKey) == 0 || len(result.ownerKey) > 256 {
		return result, ErrInvalidRecord
	}
	if result.index, err = value.int("index"); err != nil {
		return result, err
	}
	if result.index < 0 || result.index >= DefaultMaximumChunks {
		return result, ErrInvalidRecord
	}
	key := "parts"
	if result.kind == "baseline" {
		key = "operations"
	} else if result.kind != "action" {
		return result, ErrInvalidRecord
	}
	if !value.onlyKeys("$type", "version", "scope", "ownerKey", "index", "kind", key) {
		return result, ErrInvalidRecord
	}
	items, err := value.array(key)
	if err != nil {
		return result, err
	}
	if len(items) == 0 || len(items) > 128 {
		return result, ErrInvalidRecord
	}
	for _, raw := range items {
		part, err := parseObject(raw)
		if err != nil {
			return result, err
		}
		if result.kind == "action" {
			if _, has := part["sequence"]; has {
				return result, ErrInvalidRecord
			}
			part["sequence"] = json.RawMessage("1")
		}
		// Existing shape inspection covers nested boundary, scope and calendar fields.
		partRaw, err := marshalNoEscape(part)
		if err != nil {
			return result, err
		}
		shape := object{"operations": json.RawMessage(append(append([]byte{'['}, partRaw...), ']'))}
		known, err := knownChunkShape(shape)
		if err != nil {
			return result, err
		}
		if !known {
			return result, ErrInvalidRecord
		}
		operation, err := decodeOperation(part)
		if err != nil {
			return result, err
		}
		if err = ValidateOperation(operation); err != nil {
			return result, err
		}
		result.operations = append(result.operations, operation)
	}
	return result, nil
}
