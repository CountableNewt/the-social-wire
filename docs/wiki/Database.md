# Database

User-owned protocol records remain authoritative on the viewer's PDS. The Go AppView stores derived reader data and private unpublished application state. Hosted source configuration uses separate AppView and scheduling Turso databases for each environment, plus private Blob storage for encrypted attachments. Local SQLite remains supported for development and recovery.

## Store Responsibilities

| Store | Responsibility |
| --- | --- |
| Viewer and publisher PDSes | User-authored records and publisher article records |
| AppView database | Publication/feed projections, indexed entries, verified read-state projections, private drafts, analytics, and operational application state |
| Scheduling database | Durable scheduling and encrypted session state |
| Private object storage | Server-encrypted attachment ciphertext |
| Client caches | Fast startup and immediate UI state; never a substitute for canonical records |

Canonical read/unread manifests and chunks use the public PDS schemas described in [[Lexicons]]. AppView verifies their referenced content before activating its read-state projection. Legacy read marks and recovery state remain implementation concerns; do not describe a server cache purge as deleting the user's public repository records.

## SQLite and Turso

`DATABASE_BACKEND=sqlite` is the local default. Opting into `turso` requires distinct AppView and scheduling endpoint/token pairs and has no local fallback. The selected remote driver is the official pure-Go HTTP `turso.tech/database/tursogo-serverless` driver for Turso classic libSQL. Supported TLS endpoint schemes normalize to HTTPS; credential-bearing requests cannot redirect.

Local stores apply migrations before serving. Remote serving checks schema readiness and does not apply startup DDL. `AppView --initialize-only` is the explicit initialization path for the intended two stores. Never initialize hosted databases from an ordinary Preview build or point local experiments at hosted Development or Production data.

Historical migration IDs remain part of compatibility. Do not remove them, run destructive schema cleanup, or revive the retired Postgres migrator based on old runbooks. See the [current database/runtime procedures](https://tangled.org/samclemente.me/the-social-wire/blob/main/docs/architecture/standalone-reader.md) for initialization guards and environment-specific cutover requirements.

## Recovery

Use the Go `sqlite-backup` command for a no-overwrite, owner-only online SQLite snapshot. It includes committed WAL pages and verifies integrity and foreign keys. Do not copy only a live main database file. Use `database-preflight` on offline snapshots before import.

Database snapshots, matching encrypted objects, and unchanged encryption keys form one recovery set. Remote restore and reverse-transfer procedures must be rehearsed before a provider rollback after new writes. Source configuration and passing unit tests do not prove a hosted migration, backup, or restore has succeeded.

Related: [[Architecture]], [[Thin-AppView]], [[Deployment-and-environments]], [[Testing]].
