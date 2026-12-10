# PostgreSQL design

Phase 4.5.2A groups the shared owner cohort by the nullable `wafers.equipment` field. The inventory aggregates all selected groups and the page joins back to the same cohort with null distinguished from stored text. The existing owner/equipment and wafer/version indexes support exact filtering and latest prediction lookup. The revision remains `0003_quality_observations`. [Query architecture](equipment_analytics.md#investigation-and-execution)

Phase 4.5.1B uses existing wafer, job, prediction, measurement and quality constraints and indexes. The analytics transaction sets repeatable-read and read-only before setting the owner for RLS. Measurement and quality wafer uniqueness and the latest-prediction lookup preserve one row per wafer. The phase requires no migration or index changes. [Evidence and query design](operational_analytics.md)

Phase 4.5.1A adds `0003_quality_observations`. The new table has one independently received observation per wafer, four constrained nullable quality labels, a separate constrained nullable stability field, provenance and a unique attachment job. Owner-consistent foreign keys, forced RLS and select/insert policies protect the evidence. This revision also adds the `quality` job type. Existing physical measurement fields and source keys keep their prior meanings. [Schema assessment, indexes and migration rationale](quality_evidence.md#schema-decision)

Upgrade creates an empty table and replaces the job source-type check inside the migration transaction. This takes a schema lock on `ingestion_jobs` and validates its existing rows. Downgrade requires the dedicated test database and role. It restores the old job check before dropping the observation table, so retained quality jobs prevent the downgrade. For application recovery use the verified pre-upgrade backup. [Backup and upgrade commands](deployment_guide.md#phase-451a-user-verification) ? [Live acceptance](testing_report.md#phase-451a-live-acceptance)

Phase 4.2 implements the first five tables. Wafers and measurements require
owner-consistent job references. Predictions and measurements require
owner-consistent wafer references. PostgreSQL forces row-level policies on the
four owned tables. Backend code sets the authenticated owner within each
transaction. Jobs include `manual` and `measurement` source types and a
payload digest for owner-scoped retries. File identities retain the original
one-based data-row number. The migration downgrade is restricted to the
dedicated test database and role.

Phase 4.3.2 adds revision `0002_batch_metadata` over `0001_backend`.
Three nullable wafer columns preserve fields present in the original AlCu
header: `batchstart` and `batchend` (timestamps without time zone), and
`slot` (source text). Existing wafers require no backfill. The 110 APC
values stay in `apc_inputs`, with equipment in its own column. Uploads
store a SHA-256 of the exact file bytes and one-based data-row positions.
Only successful upload jobs are retained. Rejected batches leave no rows.

Phase 4.3.5 reuses `0002_batch_metadata` and the existing `measurements`
table. The API inserts one measurement and one succeeded `measurement`
job in a single owner transaction, with no file hash. The job key and payload
digest bind retries to the owner, wafer UUID and normalized measurement
request. `uq_measurements_wafer` enforces one observation per wafer even
under concurrent submissions with different keys. The API treats the observation
as immutable, including when one measured property is initially absent. The composite foreign keys
and forced RLS also apply to this route. The API stores source metadata in
`provenance` JSONB, alongside the separate `received_at` creation time.
It calculates comparisons from the latest persisted prediction on reads.
See the [physical metrology contract](api_contracts.md#physical-metrology-phase-435).

Use UUID primary keys, UTC ingestion timestamps, foreign keys, Alembic migrations and JSONB for sparse APC fields. Source manufacturing timestamps are naive as supplied unless documented otherwise. All user-owned resources scoped to authenticated owner. No hardcoded credentials.

| Table | Essential columns / constraints |
|---|---|
| users | id, email unique normalized, password_hash, created_at, active |
| ingestion_jobs | id, owner_id, source_type (upload/replay/manual/measurement), source_sha256, idempotency_key, status, counts, error_summary, timestamps; unique(owner_id,idempotency_key) |
| wafers | id, owner_id, source_record_key, source_wafer_id nullable, lot, bat_id, equipment nullable, machine, runstart/runend nullable, apc_inputs JSONB, job_id, source_row; unique(owner_id,source_record_key) |
| predictions | id, wafer_id, model_version, mean_thickness, mean_resistance, warnings JSONB, created_at; unique(wafer_id,model_version); finite positive values at service layer |
| measurements | id, wafer_id unique, mean_thickness/resistance nullable, measured quality labels nullable, stable_state nullable, thickness_points/resistance_points/resistivity_points JSONB nullable, received_at, provenance |
| replay_runs | id, owner_id, job_id, source fingerprint, cursor, state, error, created_at, finished_at |
| assistant_runs | id, owner_id, scope_type, scope_id, question, evidence_refs JSONB, answer, provider/model, status, created_at; no API keys |

Index owner/date, owner/equipment, job_id, predictions wafer/version. Ownership verified for all relationships on write/read. A retry with same key and same content returns original job; same key different content -> 409. Source key derived from source namespace + wafer ID if supplied, otherwise file hash + original row index; reject conflicting payload for same key, not silently overwrite. A measurement replay requires the original key and matching content. A subsequent attachment attempt under a different key returns 409. Transaction for batch records and predictions; failed job status recorded separately. Keep historical measurements distinct from predictions; only calculate residuals when paired values exist. No inference quality labels. User deletion/retention policy not defined; no automated deletion in MVP.
