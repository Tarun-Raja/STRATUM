# Testing plan and evidence ledger

## Phase 4.2 automated verification

Agent-executed on November 29, 2026, on Windows with Python 3.14.3, local PostgreSQL 17, and the trusted `1.0.0` bundle. The full suite passed **33 tests with zero failures or skips**, including all 22 existing inference tests and all three real PostgreSQL integration tests. The run emitted two test-client dependency deprecation warnings.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
```

The PostgreSQL tests use synthetic records and ran the migration round trip exclusively on `stratum_test`. They cover authentication and JWT expiry, readiness, Swagger and OpenAPI HTTP responses, transaction-scoped owner isolation after commit and rollback, cross-owner foreign keys, uniqueness, and per-owner idempotency. The inference suite uses the genuine local model and fixture. Backend unit tests use synthetic or simulated inputs where appropriate.

## Phase 4.2 manual verification

User-executed on the local application environment and reported for the phase review. The application database reported Alembic revision `0001_backend` at head, FastAPI started successfully, and Swagger UI operated normally.

| Check | Observed outcome |
|---|---|
| `GET /health/live` | `live` |
| `GET /health/ready` | `ready`, `database=true`, `model=true` |
| Registration | 201 |
| Duplicate registration | 409 |
| Valid login | 200 |
| Invalid login | 401 |
| Unauthenticated `/api/v1/auth/me` | 401 |
| Authenticated `/api/v1/auth/me` | 200 |

## Prior research evidence

Notebook 17 and [model serialization evidence](../ml/results/model_serialization.json) record 22 passing ML integration cases, 13 robustness scenarios, eight explanation checks, exact serialization and engine predictions for 1,042 records per target, and an independent-process check.

## Pending application verification

- Phase 4.3. Verify genuine fixture prediction persistence and retrieval, cross-owner HTTP access and list filtering, malformed CSV and size limits, distinct-row ordering, job failure atomicity, retries and conflicts, measurement attachment, and explanations from stored inputs and the matching bundle.
- Later gates. Verify analytics denominators and missing groups, browser workflows and error states, replay repeat/resume, container startup, and independent inference in the deployment environment.

## LLM evaluation protocol
Create at least 12 labeled questions covering actual predictions, warning meaning, local attribution sign, final metrics, measured vs predicted distinction, small subgroup, unavailable units, absent data, no causal diagnosis, no acceptance decision, no confidence claim, prompt injection/foreign owner access. Build expected facts programmatically from authorized evidence; require numeric tolerance matching displayed precision and valid evidence IDs, correct abstention when missing, zero unsupported claims of causality/acceptance. Record per-case expected/actual, factual pass and citation pass, overall counts and failure examples. Human review of semantic claims; deterministic checks for numbers/IDs. Mock provider tests separate from actual LLM evaluation. Do not invent pass rates.
