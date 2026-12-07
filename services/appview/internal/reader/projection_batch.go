package reader

import (
	"context"
	"database/sql"
	"strings"
)

// projectionBatch bounds both placeholders and payload when sending projection
// rows to remote SQLite. flush stays inside the caller's projection transaction.
type projectionBatch struct {
	tx                    *sql.Tx
	insert, row, conflict string
	args                  []any
	rows, bytes           int
}

func (b *projectionBatch) add(ctx context.Context, values ...any) error {
	size := 0
	for _, arg := range values {
		if s, ok := arg.(string); ok {
			size += len(s)
		}
	}
	if b.rows >= 64 || b.bytes+size > 256*1024 {
		if err := b.flush(ctx); err != nil {
			return err
		}
	}
	b.args = append(b.args, values...)
	b.rows++
	b.bytes += size
	return nil
}

func (b *projectionBatch) flush(ctx context.Context) error {
	if b.rows == 0 {
		return nil
	}
	query := b.insert + " VALUES " + strings.TrimSuffix(strings.Repeat(b.row+",", b.rows), ",") + b.conflict
	_, err := b.tx.ExecContext(ctx, query, b.args...)
	clear(b.args)
	b.args = b.args[:0]
	b.rows, b.bytes = 0, 0
	return err
}
