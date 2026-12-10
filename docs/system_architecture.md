# System architecture

Phase 4.5.2A adds the authenticated equipment analytics route to the existing operational analytics router. Within one owner snapshot, a set-based query shares the wafer cohort between inventory totals and bounded page summaries. The route reuses the shared coverage, canonical quality and stability, warning and paired error definitions. Equipment drill-down uses the existing Quality Monitoring and Wafer Explorer routes. [Equipment contract](equipment_analytics.md)

Phase 4.5.1C adds the protected, lazy-loaded `/app/quality` route and a Quality Evidence tab in Wafer Explorer. Applied filters use URL query keys and preserve the timezone-naive manufacturing source clock. The client's abortable resources let each response use its own database snapshot. Detailed analytics drives coverage and monitoring sections, and overview supplies the separate ingestion-channel composition. Native charts pair with semantic tables. Quality attachment uses an explicit review and the existing session-scoped retry lifecycle. A successful receipt triggers a wafer detail read. Analytics refetches on revisit or explicit refresh. [Frontend setup and behavior](../frontend/README.md#quality-monitoring)

Phase 4.5.1B adds two authenticated operational analytics reads. A reusable PostgreSQL wafer cohort uses explicit owner predicates, owner-consistent joins and Wafer Explorer's latest-prediction ordering. Set-based queries compute counts and target-specific errors within a read-only repeatable-read transaction. The detailed response includes bounded trend buckets and pair references. These reads use persisted workspace evidence and operate independently of model readiness. [Cohort, performance and response design](operational_analytics.md)

The Phase 4.5.1A wafer router validates a separate observed-evidence request and delegates to `store_quality_observation` in the existing authenticated owner transaction. It binds the wafer, normalized request and operation to a job and inserts the observation atomically. The wafer detail handler reads the stored receipt independently of the model runtime. The local quality extractor reads the fingerprinted research CSV and emits a request for human inspection. Prediction ingestion still supplies only the frozen feature columns to inference. [Quality evidence design](quality_evidence.md) ? [Live acceptance](testing_report.md#phase-451a-live-acceptance)

Phase 4.4.1 implements the React, TypeScript, Vite and Tailwind frontend in
`frontend/`. React Router separates the public site and authentication pages
from the protected workspace. The workspace includes an Overview, research
notes, Virtual Metrology, Wafer Explorer and a responsive inspector column.
Radix supplies accessible dialog, menu and tooltip behavior.
The public site uses scoped, lazily loaded GSAP choreography, original prerendered material artwork and an original SVG fallback.
[Frontend architecture and setup](../frontend/README.md)

The browser fetch client scopes authorization to the configured API origin.
Registration returns an ID, and sign-in fetches the current user with the
issued token. The browser keeps the token in memory. The theme is persisted as
a local preference. Vite proxies API and readiness requests to the existing
FastAPI service on loopback. Overview reads the owned wafer total and recent
page, loaded-model evidence and database and model readiness. Static public
research figures come from a tested projection of committed evidence.

Phase 4.4.4 adds a lazy-loaded, authenticated `/app/models` route. Section and target live in the URL. One abortable, authenticated GET to `/api/v1/models/current` supplies the process-local model identity and its saved evaluation. The route validates the response, reuses it while switching views and retries explicitly after failure. Version 1.0.0 aggregate supplements are generated at authoring time. Only matching versions are joined. Historical experiments, error diagnostics and chronology remain separately labeled and readable during an outage. No model execution or database mutation occurs on this route. [Model evidence inventory](model_analytics.md)

Phase 4.4.3 adds the protected `/app/wafers` registry and `/app/wafers/{uuid}`
investigation route. The registry uses the existing owner-scoped equipment,
ingestion-job and processing-start filters with server pagination. Wafer detail
reads the stored inputs, prediction history and physical observations. The
explanation endpoint computes both Local TreeSHAP targets for the latest
persisted prediction. Explicit confirmation attaches the single immutable
observation allowed per wafer, and a fresh detail read supplies the comparison.
[Explorer behavior and limitations](../frontend/README.md#wafer-explorer)

Phase 4.2 implements the FastAPI factory, authentication, health endpoints,
PostgreSQL schema and trusted model lifecycle. The model has one inference
slot per process. See [backend setup](../backend/README.md) for local operation.

React/TypeScript/Vite + Tailwind/Radix -> FastAPI /api/v1 -> SQLAlchemy 2 + Alembic + PostgreSQL. Native HTML and CSS render the model analytics charts and data alternatives. Backend modular monolith with routers, schemas, services and configuration. Backend imports the existing root `ml/` as a library. One engine per backend process, inference synchronous CPU work off async event loop, bounded concurrency. Start with one worker to avoid XGBoost oversubscription. Read-only trusted bundle mount. Use SQLAlchemy transactions and explicit ownership filters. Inference startup needs the trusted bundle.

Suggested layout:
```
backend/app/{main.py,config.py,db.py,models/,schemas/,routers/,services/}
backend/alembic/
frontend/src/{pages/,components/,api/,types/}
scripts/{replay.py,build_model_artifacts.py}
tests/  # preserve existing ML tests
compose.yaml
.env.example
```
Data flow: authenticate -> parse/validate input -> persist job metadata -> invoke engine on canonical feature frame -> transactionally persist wafer/prediction data -> return IDs and warnings. Measurements later attach to same owned wafer and never change frozen prediction. Explanation computed from stored APC snapshot and matching model version; if unavailable return explicit error. LLM consumes server-generated limited evidence, not full arbitrary SQL or files. Replay command reads verified local source, processes chronological records in staged process/measurement steps, logs progress and can resume idempotently. A scheduled invocation can use OS scheduler; no scheduler required inside web process. Keep audit timestamps distinct from manufacturing times (source timezone unverified).
