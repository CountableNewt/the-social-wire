package operations

// schemaTables is SQLiteOperationsStore's Schema.sqlite, verbatim.
const schemaTables = `
CREATE TABLE IF NOT EXISTS operations_service_state (
  service TEXT NOT NULL, environment TEXT NOT NULL, instance_id TEXT NOT NULL,
  liveness TEXT NOT NULL CHECK (liveness IN ('healthy', 'degraded', 'unhealthy', 'unknown')),
  readiness TEXT NOT NULL CHECK (readiness IN ('healthy', 'degraded', 'unhealthy', 'unknown')),
  freshness TEXT NOT NULL CHECK (freshness IN ('healthy', 'degraded', 'unhealthy', 'unknown')),
  completeness TEXT NOT NULL CHECK (completeness IN ('healthy', 'degraded', 'unhealthy', 'unknown')),
  dependency_state TEXT NOT NULL DEFAULT '{}', version TEXT, started_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL,
  PRIMARY KEY (service, environment, instance_id)
);
CREATE TABLE IF NOT EXISTS operations_trace_spans (
  environment TEXT NOT NULL, id TEXT NOT NULL, trace_id TEXT NOT NULL, parent_span_id TEXT, service TEXT NOT NULL,
  name TEXT NOT NULL, started_at TEXT NOT NULL, duration_ms REAL NOT NULL, status TEXT NOT NULL,
  attributes TEXT NOT NULL DEFAULT '{}', expires_at TEXT NOT NULL,
  PRIMARY KEY (environment, id)
);
CREATE TABLE IF NOT EXISTS operations_metric_rollups (
  environment TEXT NOT NULL, bucket_start TEXT NOT NULL, metric_name TEXT NOT NULL, dimensions_hash TEXT NOT NULL,
  dimensions TEXT NOT NULL DEFAULT '{}', sample_count INTEGER NOT NULL DEFAULT 0,
  value_sum REAL NOT NULL DEFAULT 0, value_min REAL, value_max REAL,
  histogram_buckets TEXT NOT NULL DEFAULT '{}', expires_at TEXT NOT NULL,
  PRIMARY KEY (environment, bucket_start, metric_name, dimensions_hash)
);
CREATE TABLE IF NOT EXISTS operations_events (
  id TEXT NOT NULL, service TEXT NOT NULL, environment TEXT NOT NULL, instance_id TEXT NOT NULL,
  event_name TEXT NOT NULL, occurred_at TEXT NOT NULL, request_id TEXT, trace_id TEXT,
  attributes TEXT NOT NULL DEFAULT '{}', expires_at TEXT NOT NULL,
  PRIMARY KEY (environment, id)
);
CREATE TABLE IF NOT EXISTS appview_ingestion_stream_state (
  environment TEXT NOT NULL, source TEXT NOT NULL,
  connection_state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (connection_state IN ('connected', 'disconnected', 'reconnecting', 'unknown')),
  connected_at TEXT,
  last_disconnect_at TEXT, last_disconnect_reason TEXT, last_received_cursor INTEGER,
  last_received_event_at TEXT, last_received_at TEXT, last_committed_cursor INTEGER,
  last_committed_event_at TEXT, last_committed_at TEXT, queue_depth INTEGER NOT NULL DEFAULT 0,
  queue_capacity INTEGER, queue_overflow_total INTEGER, queue_observed_at TEXT,
  transport_heartbeat_at TEXT, last_indexed_mutation_at TEXT,
  projection_watermark TEXT, validation_watermark TEXT,
  heartbeat_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  CHECK (queue_depth >= 0), CHECK (queue_capacity IS NULL OR queue_capacity > 0),
  CHECK (queue_overflow_total IS NULL OR queue_overflow_total >= 0),
  PRIMARY KEY (environment, source)
);
CREATE TABLE IF NOT EXISTS appview_ingestion_inbox (
  environment TEXT NOT NULL, source_generation TEXT NOT NULL, seq INTEGER NOT NULL,
  source_host TEXT NOT NULL, cursor_kind TEXT NOT NULL CHECK (cursor_kind = 'jetstream_v2_seq'),
  event_kind TEXT NOT NULL, repo_did TEXT NOT NULL, collection TEXT, operation TEXT,
  repo_rev TEXT, record_key TEXT, record_cid TEXT, payload TEXT NOT NULL,
  event_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'leased', 'retry', 'applied', 'dead_letter', 'filtered_scope')),
  attempt_count INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_owner TEXT, lease_token TEXT, lease_expires_at TEXT,
  failure_category TEXT, failure_reason TEXT, staged_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, applied_at TEXT, dead_lettered_at TEXT,
  reconciled_at TEXT, filtered_scope_policy TEXT, filtered_scope_at TEXT, expires_at TEXT,
  CHECK (seq >= 0), CHECK (attempt_count >= 0),
  CHECK ((status = 'leased' AND lease_owner IS NOT NULL AND lease_token IS NOT NULL
    AND lease_expires_at IS NOT NULL) OR status != 'leased'),
  CHECK (status != 'applied' OR applied_at IS NOT NULL),
  CHECK (status != 'dead_letter' OR dead_lettered_at IS NOT NULL),
  CHECK ((status = 'filtered_scope' AND filtered_scope_policy IS NOT NULL
    AND length(filtered_scope_policy) BETWEEN 1 AND 128
    AND filtered_scope_at IS NOT NULL AND applied_at IS NULL AND reconciled_at IS NULL)
    OR (status != 'filtered_scope' AND filtered_scope_policy IS NULL AND filtered_scope_at IS NULL)),
  PRIMARY KEY (environment, source_generation, seq)
);
CREATE TABLE IF NOT EXISTS appview_ingestion_leases (
  environment TEXT NOT NULL, lease_name TEXT NOT NULL, source_generation TEXT NOT NULL,
  owner_id TEXT NOT NULL, fencing_token INTEGER NOT NULL, acquired_at TEXT NOT NULL,
  lease_expires_at TEXT NOT NULL, released_at TEXT, updated_at TEXT NOT NULL,
  CHECK (fencing_token > 0), PRIMARY KEY (environment, lease_name)
);
CREATE TABLE IF NOT EXISTS operations_role_leases (
  environment TEXT NOT NULL, role TEXT NOT NULL, owner_id TEXT NOT NULL,
  fencing_token INTEGER NOT NULL, acquired_at TEXT NOT NULL,
  lease_expires_at TEXT NOT NULL, released_at TEXT, updated_at TEXT NOT NULL,
  CHECK (length(environment) BETWEEN 1 AND 32),
  CHECK (length(role) BETWEEN 1 AND 128),
  CHECK (length(owner_id) BETWEEN 1 AND 255),
  CHECK (fencing_token > 0), CHECK (lease_expires_at > acquired_at),
  PRIMARY KEY (environment, role)
);
CREATE INDEX IF NOT EXISTS operations_role_leases_expiry_idx
  ON operations_role_leases (environment, lease_expires_at, role);
CREATE TABLE IF NOT EXISTS appview_ingestion_gaps (
  environment TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, start_cursor INTEGER, end_cursor INTEGER,
  start_time TEXT, end_time TEXT, reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('suspected', 'confirmed', 'backfill_queued',
    'backfilling', 'verification_required', 'resolved', 'ignored')),
  collections TEXT NOT NULL DEFAULT '[]', detected_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  backfill_job_id TEXT, discovered_count INTEGER NOT NULL DEFAULT 0,
  processed_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0,
  reconciled_count INTEGER NOT NULL DEFAULT 0, expires_at TEXT,
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  CHECK (start_cursor IS NULL OR end_cursor IS NULL OR start_cursor < end_cursor),
  CHECK (discovered_count >= 0 AND processed_count >= 0 AND failed_count >= 0
    AND reconciled_count >= 0 AND failed_count <= processed_count
    AND reconciled_count <= processed_count),
  PRIMARY KEY (environment, id)
);
`

// schemaIndexes is SQLiteOperationsStore's Schema.indexes, verbatim.
const schemaIndexes = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_stream_environment_source
  ON appview_ingestion_stream_state (environment, source);
CREATE UNIQUE INDEX IF NOT EXISTS idx_metric_rollup_environment_key
  ON operations_metric_rollups (environment, bucket_start, metric_name, dimensions_hash);
CREATE INDEX IF NOT EXISTS idx_operations_trace_spans_trace
  ON operations_trace_spans (environment, trace_id, started_at);
CREATE INDEX IF NOT EXISTS idx_operations_active_gaps
  ON appview_ingestion_gaps (environment, detected_at DESC, id DESC)
  WHERE status NOT IN ('resolved', 'ignored');
CREATE INDEX IF NOT EXISTS idx_appview_ingestion_inbox_claim
  ON appview_ingestion_inbox
    (environment, source_generation, status, next_attempt_at, seq)
  WHERE status IN ('pending', 'leased', 'retry');
CREATE INDEX IF NOT EXISTS idx_appview_ingestion_inbox_repo_fifo
  ON appview_ingestion_inbox (environment, source_generation, repo_did, seq)
  WHERE status IN ('pending', 'leased', 'retry');
`
