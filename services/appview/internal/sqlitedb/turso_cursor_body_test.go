package sqlitedb

import (
	"errors"
	"io"
	"strconv"
	"strings"
	"testing"
)

func TestTursoCursorBodyPreservesFramesAndStopsAtTerminator(t *testing.T) {
	const prefix = "{\"baton\":\"retained\"}\n" +
		"{\"type\":\"row\",\"row\":[{\"type\":\"text\",\"value\":\"replication_index\"}]}\n" +
		"{\"type\":\"future_extension\",\"replication_index\":null}\n"
	const marker = "{\"type\":\"replication_index\",\"replication_index\":null}\n"
	for _, chunk := range []int{1, 7, 4096} {
		t.Run(strconv.Itoa(chunk), func(t *testing.T) {
			source := &chunkedCursorBody{remaining: prefix + marker, chunk: chunk, endErr: errors.New("HTTP tail must not be read")}
			body := newTursoCursorBody(source)
			var result strings.Builder
			buffer := make([]byte, 3)
			if _, err := io.CopyBuffer(&result, body, buffer); err != nil {
				t.Fatal(err)
			}
			if result.String() != prefix+marker || source.tailReads != 0 {
				t.Fatal("cursor bytes changed, embedded marker ended stream, or HTTP tail was read")
			}
			if err := body.Close(); err != nil {
				t.Fatal(err)
			}
			_ = body.Close()
			if source.closes != 1 {
				t.Fatal("underlying body was not closed exactly once")
			}
		})
	}
}

func TestTursoCursorBodyPreservesLegacyAndInvalidResponses(t *testing.T) {
	failure := errors.New("upstream stream failed")
	for _, test := range []struct {
		name, input string
		err         error
	}{
		{"legacy-no-marker", "{\"type\":\"step_end\"}\n", io.EOF},
		{"malformed-marker", "{\"type\":\"replication_index\"\n", failure},
		{"truncated-row", "{\"type\":\"row\"", failure},
		{"error-before-marker", "{\"type\":\"error\"}\n", failure},
	} {
		t.Run(test.name, func(t *testing.T) {
			source := &chunkedCursorBody{remaining: test.input, chunk: 7, endErr: test.err}
			result, err := io.ReadAll(newTursoCursorBody(source))
			if string(result) != test.input {
				t.Fatal("response bytes changed")
			}
			if test.err == io.EOF {
				if err != nil {
					t.Fatal(err)
				}
			} else if !errors.Is(err, test.err) {
				t.Fatal("underlying error was hidden")
			}
		})
	}
}

type chunkedCursorBody struct {
	remaining string
	chunk     int
	endErr    error
	tailReads int
	closes    int
}

func (b *chunkedCursorBody) Read(p []byte) (int, error) {
	if len(b.remaining) == 0 {
		b.tailReads++
		return 0, b.endErr
	}
	n := min(len(p), b.chunk, len(b.remaining))
	copy(p, b.remaining[:n])
	b.remaining = b.remaining[n:]
	return n, nil
}

func (b *chunkedCursorBody) Close() error {
	b.closes++
	return nil
}
