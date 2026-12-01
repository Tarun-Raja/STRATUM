# Deployment guide

## Phase 4.4.1 local frontend

Use Node.js 24.x and npm 11.x and start the existing backend with its trusted
bundle and migrated PostgreSQL schema. Run `npm.cmd ci` and
`npm.cmd run dev -- --port 5173 --strictPort` from `frontend/`. The Vite proxy
forwards `/api/v1/` and `/health/` to `http://127.0.0.1:8000`. The backend
keeps its existing CORS policy. [Local setup](../frontend/README.md)

`npm.cmd run build` creates a static SPA in `frontend/dist/`. A production
host should serve that directory with HTTPS, forward the API and health
prefixes to FastAPI, and use `index.html` as the fallback for SPA routes.
For separate origins, configure the public `VITE_API_BASE_URL` at build time
and allow the exact frontend origin in backend CORS. Keep database credentials,
JWT secrets and the trusted bundle on the backend. Production hosting remains
proposed.

## Proposed deployment
Local first. Preserve exact model runtime from metadata.json (Python 3.14.3 and recorded library pins). Verify actual platform wheels and dependency compatibility before choosing image. Do not disable registry checks; if Linux incompatibility blocks container, use verified Windows local backend and PostgreSQL container, document limitation. Keep application-only dependencies separate where practical; pin after resolution. Do not copy raw dataset or secrets into image. Mount trusted bundle read-only, explicitly set model path/version. PostgreSQL persistent volume; run Alembic migration as explicit step before app startup. Backend readiness depends on DB and model; frontend build and explicit API origin. Configure environment: DATABASE_URL, JWT_SECRET, token TTL, CORS_ORIGINS, MODEL_BUNDLE_PATH, upload limits, optional LLM provider/model/key, approved replay source path. `.env.example` placeholders only. Keep actual `.env` ignored.

Proposed local commands after implementation: `docker compose config`, `docker compose up --build`, migration command as documented by actual implementation, health checks, browser demo, pytest and frontend build. Do not claim these commands work until executed. For cloud, only after local gate: verify hosting runtime, persistent managed PostgreSQL, HTTPS, environment secrets, trusted artifact transfer and health checks. No public raw-data endpoints. Record deployed URL only if actually reachable. Model generation remains via Notebook 17 until verified CLI reproduces metrics and population fingerprints; CLI stages a new unreleased bundle, never overwrites v1.0.0. See existing docs/model_artifact_build.md.
