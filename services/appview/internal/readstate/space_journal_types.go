package readstate

import "context"

const (
	SpaceJournalCollection      = "app.thesocialwire.readStateJournal"
	SpaceJournalShardCollection = "app.thesocialwire.readStateJournalShard"
)

// SpaceJournalScope binds records to one account and its permissioned Space.
type SpaceJournalScope struct {
	ViewerDID string `json:"viewerDid"`
	SpaceURI  string `json:"spaceUri"`
}

// SpaceJournalOrder is persisted with the client outbox before publication.
type SpaceJournalOrder struct {
	Lamport  int64  `json:"lamport"`
	DeviceID string `json:"deviceId"`
	Counter  int64  `json:"counter"`
}

type SpaceJournalPage struct {
	Records []FetchedRecord
	Cursor  string
}

// SpaceJournalRepository fetches authenticated Space data from the viewer's
// resolved PDS. Implementations must not substitute public-repository reads.
type SpaceJournalRepository interface {
	ListRecords(context.Context, string, string) (SpaceJournalPage, error)
	GetRecord(context.Context, string, string) (*FetchedRecord, error)
}

type SpaceJournalBaseline struct {
	Operations   []Operation `json:"operations"`
	LastSequence int64       `json:"lastSequence"`
	Sources      []Reference `json:"sources"`
}

type SpaceJournalAction struct {
	// Parts retain bounded immutable fragments of the complete intent.
	Parts []Operation
	Order SpaceJournalOrder
}

type LoadedSpaceJournal struct {
	CommitReferences []Reference
	Projection       *Projection
	Baseline         *SpaceJournalBaseline
	Actions          []SpaceJournalAction
	MaxLamport       int64
	RecordCount      int
	RecordBytes      int
}

type spaceJournalCommit struct {
	kind         string
	scope        SpaceJournalScope
	payloadHash  string
	shards       []Reference
	itemCount    int
	actionID     string
	order        SpaceJournalOrder
	lastSequence int64
	sources      []Reference
}

type spaceJournalShard struct {
	kind       string
	ownerKey   string
	index      int
	operations []Operation
}
