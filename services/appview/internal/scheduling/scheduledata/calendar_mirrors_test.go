package scheduledata

import (
	"path/filepath"
	"testing"
)

func TestCalendarMirrorBindingsSurviveRestartWithoutPublishingJobs(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "scheduling.sqlite")
	store, err := Open(ctx, path, "fixture-key", true)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := store.BindCalendarMirror(ctx, "operator", "at://source/at.skej.schedule/post", "2026-01-01T00:00:00Z"); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = Open(ctx, path, "fixture-key", true)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	due, err := store.CalendarMirrorsDue(ctx, "2026-01-01T00:00:00Z", 10)
	if err != nil || len(due) != 1 {
		t.Fatalf("durable idempotent binding: %+v %v", due, err)
	}
	jobs, err := store.ListScheduleJobs(ctx, "operator")
	if err != nil || len(jobs) != 0 {
		t.Fatalf("unexpected publishing jobs: %+v %v", jobs, err)
	}
	if err := store.CompleteCalendarMirror(ctx, "operator", due[0].ScheduleURI, "2026-01-02T00:00:00Z", "event-cid"); err != nil {
		t.Fatal(err)
	}
	due, err = store.CalendarMirrorsDue(ctx, "2026-01-01T00:00:00Z", 10)
	if err != nil || len(due) != 0 {
		t.Fatal("binding was not delayed")
	}
	if err := store.WakeCalendarMirrors(ctx, "at://source/at.skej.schedule/post", "2026-01-01T00:00:00Z"); err != nil {
		t.Fatal(err)
	}
	due, err = store.CalendarMirrorsDue(ctx, "2026-01-01T00:00:00Z", 10)
	if err != nil || len(due) != 1 || due[0].EventCID != "event-cid" {
		t.Fatalf("wake lost binding state: %+v %v", due, err)
	}
}
func TestCalendarMirrorMigrationRejectsPreviousRemoteCertification(t *testing.T) {
	store, err := Open(t.Context(), ":memory:", "fixture-key", true)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if err := store.markReady(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.ExecContext(t.Context(), "UPDATE scheduler_schema_readiness SET version='scheduling-turso-v1'"); err != nil {
		t.Fatal(err)
	}
	if err := store.verifySchemaVersion(t.Context()); err == nil {
		t.Fatal("previous schema certification accepted without mirror migration")
	}
	if err := store.markReady(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := store.verifySchemaVersion(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := store.BindCalendarMirror(t.Context(), "operator", "schedule", "now"); err != nil {
		t.Fatalf("mirror schema missing: %v", err)
	}
}
