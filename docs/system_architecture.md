# Proposed system architecture

Phase 4.2 implements the FastAPI factory, authentication, health endpoints,
PostgreSQL schema and trusted model lifecycle. The model has one inference
slot per process. See [backend setup](../backend/README.md) for local operation.

React/TypeScript/Vite + Tailwind/shadcn + Recharts -> FastAPI /api/v1 -> SQLAlchemy 2 + Alembic + PostgreSQL. Backend modular monolith with routers, schemas, services, repositories and configuration. Existing root `ml/` imported as library, not copied. One engine per backend process, inference synchronous CPU work off async event loop, bounded concurrency; start with one worker to avoid XGBoost oversubscription. Read-only trusted bundle mount. Use SQLAlchemy transactions, explicit ownership filters. No raw CSV needed at inference startup.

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
