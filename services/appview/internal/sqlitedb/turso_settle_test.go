package sqlitedb

import (
	"context"
	"database/sql/driver"
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"
)

// slowTursoSession answers after latency, or fails when its request is abandoned.
type slowTursoSession struct {
	fakeTursoSession
	latency   time.Duration
	abandoned bool
}

func (s *slowTursoSession) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	select {
	case <-time.After(s.latency):
		return s.fakeTursoSession.ExecContext(context.WithoutCancel(ctx), query, args)
	case <-ctx.Done():
		s.abandoned = true
		return nil, ctx.Err()
	}
}

func TestCanceledBeginRollsBackGrantedLock(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		session := &slowTursoSession{latency: 100 * time.Millisecond}
		connection := &tursoConnection{remoteSession: session}
		ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
		defer cancel()
		if _, err := connection.BeginTx(ctx, driver.TxOptions{}); !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("cancellation lost: %v", err)
		}
		if session.abandoned || !slices.Equal(session.queries, []string{"BEGIN IMMEDIATE; SELECT 1", "ROLLBACK; SELECT 1"}) {
			t.Fatalf("granted lock was stranded: %v", session.queries)
		}
		if connection.writing || !connection.IsValid() {
			t.Fatal("rolled-back connection was not reusable")
		}
	})
}

func TestCanceledQueuedBeginReturnsAfterGrace(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		session := &slowTursoSession{latency: 20 * time.Second}
		connection := &tursoConnection{remoteSession: session}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		started := time.Now()
		_, err := connection.BeginTx(ctx, driver.TxOptions{})
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(started) != time.Second+beginSettleGrace || !session.abandoned {
			t.Fatalf("queued admission was not bounded: %v after %s", err, time.Since(started))
		}
	})
}

func TestCanceledStatementSettlesOnlyInsideWriteTransaction(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		session := &slowTursoSession{latency: 100 * time.Millisecond}
		connection := &tursoConnection{remoteSession: session}
		tx, err := connection.BeginTx(t.Context(), driver.TxOptions{})
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
		defer cancel()
		if _, err := connection.ExecContext(ctx, "INSERT INTO entries VALUES (1)", nil); err != nil || session.abandoned {
			t.Fatalf("lock-holding statement was abandoned: %v", err)
		}
		if err := tx.Rollback(); err != nil {
			t.Fatal(err)
		}
		plain, stop := context.WithTimeout(t.Context(), 50*time.Millisecond)
		defer stop()
		if _, err := connection.ExecContext(plain, "INSERT INTO entries VALUES (1)", nil); !errors.Is(err, context.DeadlineExceeded) || !session.abandoned {
			t.Fatalf("statement without a lock ignored cancellation: %v", err)
		}
	})
}
