package reader

import (
	"context"
	"database/sql"
	"encoding/json"
	"strconv"
	"strings"
)

// A bound JSON array avoids SQLite's per-statement parameter limit and keeps
// large remote installations within the write transaction's time budget.
type projectionBatch struct {
	tx       *sql.Tx
	insert   string
	conflict string
	data     []byte
	columns  int
}

func (b *projectionBatch) add(ctx context.Context, values ...any) error {
	row, err := json.Marshal(values)
	if err != nil {
		return err
	}
	// Reserve room for the comma before this row and the closing bracket.
	if len(b.data) != 0 && len(b.data)+len(row)+2 > 256*1024 {
		if err := b.flush(ctx); err != nil {
			return err
		}
	}
	if len(b.data) == 0 {
		b.columns = len(values)
		b.data = append(b.data, '[')
	} else {
		b.data = append(b.data, ',')
	}
	b.data = append(b.data, row...)
	return nil
}

func (b *projectionBatch) flush(ctx context.Context) error {
	if len(b.data) == 0 {
		return nil
	}
	columns := make([]string, b.columns)
	for i := range columns {
		columns[i] = "json_extract(value,'$[" + strconv.Itoa(i) + "]')"
	}
	// SQLite needs a WHERE before ON CONFLICT when inserting from a SELECT.
	query := b.insert + " SELECT " + strings.Join(columns, ",") + " FROM json_each(?) WHERE 1 " + b.conflict
	_, err := b.tx.ExecContext(ctx, query, string(append(b.data, ']')))
	b.data = b.data[:0]
	return err
}
