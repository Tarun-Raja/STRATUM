# Observed quality and process stability

Phase 4.5.1A is complete and accepted. A quality observation belongs to one persisted wafer and records the source's assessment. Owners can attach it before or after physical metrology. Wafer detail exposes both independently.

## Evidence inventory

The local AlCu CSV matched the SHA-256 in `ml/results/model_serialization.json`. Its 178 columns and 5,208 rows contain 5,208 distinct wafer IDs. Notebook 06 checks the recorded overall indicator against all three property labels across this population. Physical SPC consists of 17 thickness points, 17 sheet-resistance points and 17 derived resistivity points. Resistivity uses corresponding thickness and resistance points and has no independent regression target in STRATUM. Physical units remain unverified. [Infineon dataset description, sections 2–4](https://zenodo.org/records/23442538)

| Field | Original CSV → canonical value | Count in the verified source |
| --- | --- | ---: |
| `quality_thickness` | `good` → `good`, `bad` → `bad` | 5,196 good, 12 bad |
| `quality_resistance` | Same property encoding | 5,146 good, 62 bad |
| `quality_resistivity` | Same property encoding | 4,913 good, 295 bad |
| `quality_overall` | `0` → `good`, `1` → `bad` | 4,873 good, 335 bad |
| `stable_state` | `1` → `stable`, `0` → `unstable` | 4,438 stable, 770 unstable |

A good property label records that all 17 values satisfied the source limits. The source gives a bad overall label when any property is bad. All 5,208 observed overall labels agree with the components. Stability describes the source's target-power condition. Among the 770 unstable observations, 694 have good overall quality. STRATUM retains recorded values, including any supplied disagreement. It never calculates overall quality from components, estimates an engineering threshold or assigns quality from a prediction. [Dataset definitions](https://zenodo.org/records/23442538)

## Schema decision

Revision `0002_batch_metadata` has nullable `measurements.thickness_quality`, `resistance_quality` and `stable_state` text fields and three nullable JSONB arrays (`thickness_points`, `resistance_points`, `resistivity_points`). It lacks overall and resistivity labels. The existing measurement attachment accepts one or both measured means and provenance. It permits one immutable measurement per wafer, even when partial.

Adding fields to that row would require modifying a past observation, reserving its only slot for quality, or combining two separate source events into one job and receipt. Revision `0003_quality_observations` instead adds one immutable `quality_observations` child per wafer with its own job and provenance. Quality writes target this table exclusively. Legacy measurement values retain their original representation on reads. There is no copying of labels, SPC points or existing records during migration.

The four nullable labels and separate nullable stability column have database checks on their vocabularies and a check requiring an observed value. A unique wafer constraint arbitrates simultaneous attachments. A unique job constraint binds each receipt to one operation. Composite owner/wafer and owner/job foreign keys prevent cross-owner links and parent deletion while referenced. An owner/receipt-time index supports subsequent monitoring queries.

PostgreSQL forces RLS using the same transaction-local owner setting as existing records. Policies allow owner-scoped SELECT and INSERT. Direct row UPDATE and DELETE have no policy. The migration revokes PUBLIC table privileges and the creating role's TRUNCATE privilege. As with existing tables, a database administrator or schema owner with DDL authority can alter protections. Authentication and explicit owner filters apply to application queries.

## Attachment and retrieval

`POST /api/v1/wafers/{id}/quality-observation` accepts a JSON object, a bearer token and an optional `Idempotency-Key`. Send canonical strings from the table above. Omission and JSON `null` both mean unavailable. At least one of the five fields must be present and non-null. Stability alone is sufficient. The first accepted request closes this wafer's quality attachment, including all missing fields. Supply all available evidence together.

Required `provenance` uses the physical observation convention. `source_type` is `manual` or `infineon_alcu`. Both require `source_reference`. A manual reference is a 1–128 character identifier beginning with an ASCII letter or digit, with letters, digits, dots, underscores and hyphens permitted thereafter. A manual `source_wafer_id` is optional and must match the stored source ID when supplied. The original dataset filename is reserved for historical evidence. Optional `measured_at` records a known observation event time with seconds and an explicit timezone, normalized to UTC. Original batch and process times do not establish that event time. The server records `received_at` independently.

Historical provenance requires the exact filename `apc_spc_AlCu_inputs_outputs.csv`, exact source ID and canonical `infineon-alcu` namespace. All IDs in the verified v2 file are ten uppercase alphanumeric characters beginning with V. The internal operation checks the wafer's source key and the originating upload's historical-format payload digest, including its namespace and file hash. A manual prediction, custom demonstration namespace or prediction-format upload cannot supply that origin. These checks bind the caller's claim to the stored operation. The API does not authenticate the manufacturing source or compare submitted labels against a local file. The local extractor performs the original-file and row verification.

A successful attachment returns HTTP 201 with the five fields, normalized provenance, `id`, `wafer_id`, `job_id` and `received_at`. The owner-scoped `quality` job and observation commit atomically. The same key, normalized body and wafer return HTTP 200 with the original receipt. A changed valid request using that key yields `409 idempotency_conflict`. Another key on the same wafer yields `409 quality_conflict`, even for the same evidence. Without a supplied key each attempt gets a new key.

`GET /api/v1/wafers/{id}` includes `quality_observation`, either JSON `null` or the saved receipt. The existing inputs, prediction warnings, measurements and comparisons keep their previous contracts. Both attachment and retrieval use the database during a model outage. Validation errors use the existing `error` envelope. Invalid or duplicate JSON members, unknown fields, unsupported encodings, invalid provenance and empty evidence return 422. Identity or originating-job mismatches return `422 quality_source_mismatch`. Missing authentication returns 401. A missing or foreign wafer returns 404 for an authenticated valid request.

For historical AlCu v2 requests, the API rejects a supplied non-null `measured_at` because the specified original source has no quality observation timestamp. A manually recorded observation can carry a known observation time.

## Wafer Explorer workflow

Phase 4.5.1C adds a Quality Evidence tab for the canonical receipt. It displays all five observed fields, provenance, the observation timestamp when supplied, and the application's receipt time. The observation and attachment job identifiers are available through a disclosure. Physical measurements retain their own tab.

For an open slot, the owner explicitly chooses source provenance, enters the recorded values and reviews the immutable request. Any fields left unavailable remain so after a partial attachment. The form defaults to manual provenance. An uncertain request can be retried with the same confirmed payload and key in the same sign-in session. A success or user-initiated conflict check reads wafer detail again. [Read-only browser checks and optional owner-executed procedure](deployment_guide.md#phase-451c-browser-verification)

## Source extraction and scope

From the repository root, run `.\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id V612558718`. The utility checks the fixed local source against the committed research fingerprint, verifies title, required unique headers and row widths, then requires exactly one case-sensitive ID match. It maps only the documented tokens, preserves blank observations as null and prints the attachment JSON. Original source rows contain no observation event timestamp. The utility reads files locally and requires no database connection. The existing physical extractor remains available separately.

Historical prediction upload still discards all targets, quality fields and stability before model invocation. In Phase 4.5.1A, the owner verified the first genuine historical receipt and its persistence across sessions. The Phase 4.5.1B API aggregates canonical quality and stability evidence for the owning workspace. In Phase 4.5.1C, the owner inspected the first receipt and created a second genuine receipt through Wafer Explorer, then confirmed persistence after refresh. All three subphases are complete and accepted. Wafer acceptance decisions remain outside the application contract. [Phase 4.5.1A live acceptance](testing_report.md#phase-451a-live-acceptance) · [Phase 4.5.1C browser acceptance](testing_report.md#phase-451c-live-browser-acceptance)
