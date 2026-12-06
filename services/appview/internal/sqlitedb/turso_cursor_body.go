package sqlitedb

import (
	"bufio"
	"encoding/json"
	"io"
	"sync"
)

// tursoCursorBody frames the official driver's cursor response at the protocol
// terminator. The driver otherwise waits for HTTP EOF after completed SQL,
// which can exhaust the query deadline while a proxy holds the response open.
// All entries, including the terminator, still pass through driver validation.
// https://github.com/tursodatabase/turso/blob/main/serverless/PROTOCOL.md#726-replication_index-terminator
type tursoCursorBody struct {
	source     io.ReadCloser
	reader     *bufio.Reader
	pending    []byte
	readErr    error
	terminated bool
	closeOnce  sync.Once
	closeErr   error
}

func newTursoCursorBody(source io.ReadCloser) *tursoCursorBody {
	return &tursoCursorBody{source: source, reader: bufio.NewReader(source)}
}

func (b *tursoCursorBody) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if len(b.pending) == 0 {
		if b.readErr != nil {
			return 0, b.readErr
		}
		if b.terminated {
			return 0, io.EOF
		}
		// Keep at most one pending line, matching the driver's line-based decoder.
		// ReadBytes accepts large result rows without imposing a new size limit.
		b.pending, b.readErr = b.reader.ReadBytes('\n')
		var entry struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(b.pending, &entry) == nil && entry.Type == "replication_index" {
			b.terminated = true
		}
		if len(b.pending) == 0 {
			return 0, b.readErr
		}
	}
	n := copy(p, b.pending)
	b.pending = b.pending[n:]
	return n, nil
}

func (b *tursoCursorBody) Close() error {
	b.closeOnce.Do(func() { b.closeErr = b.source.Close() })
	return b.closeErr
}
