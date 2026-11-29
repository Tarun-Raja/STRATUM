# Testing plan and evidence ledger

## Phase 4.3.1 automated verification

On November 29, 2026, the full suite on Windows with `.venv-app`, the trusted
`1.0.0` bundle and local PostgreSQL reported **57 passed, 2 warnings in 8.39s**.
All 33 prior cases and 24 new cases ran. The two warnings are deprecations
from the Starlette test client and its AnyIO integration.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
```

| Check | Observed outcome |
|---|---|
| Genuine historical fixture | HTTP 201. Both values and the entire engine envelope matched direct inference exactly. Both values also matched the fixture's recorded predictions within the research test tolerance. |
| Persistence and access | The authenticated owner's successful job, canonical inputs, metadata, warnings and versioned prediction were read back from PostgreSQL. A second owner could use the same source and key independently. RLS hid all three first-owner IDs. Anonymous submission returned 401. |
| Input contract and JSON | Missing, extra and duplicate keys, boolean/string/nonfinite sensor values and all-null APC records returned 422. Nullable sensors and blank, null or unknown equipment preserved the engine warnings. The successful response round-tripped through strict JSON. Synthetic nonfinite engine output returned a redacted 500 and rolled back. |
| Retry and conflict | Reordered JSON keys replayed the original body even with the model offline. Two simultaneous identical requests gave 201 and 200 with one inference and one job/wafer/prediction. Competing payloads gave 201 and 409. Reusing a source identity under a different key returned 409. |
| Failure atomicity | A synthetic invalid prediction insert hit the real PostgreSQL positive-value constraint. The API returned a redacted 500, all three row counts were zero, and retrying the key returned 201. A new request during a simulated model outage returned 503 and left zero rows. |

Every PostgreSQL integration test used the shared database/role guard for
`stratum_test`. Accounts, source metadata, altered inputs and injected failures
are synthetic. An initial sandboxed run of the prior 33 tests hit access
denials for the protected model bundle and pytest temporary directory.
The same command with filesystem permission passed all 33 before the new
tests were added.

Both manual PowerShell blocks passed a syntax check. The interactive account
walkthrough is available in the [API contract](api_contracts.md#manual-verification-with-the-historical-fixture).

### Final pre-commit rerun

The same command passed **57 tests in 9.37 seconds**, including all 22 original
ML inference tests, with zero failures, zero skips and the two test-client
deprecation warnings. The historical persistence test also checks the exact
set of JSONB keys before reconstructing the 111-field model input. It compares
the complete stored warning object with direct inference and replays the
persisted response with the model offline.

A separate Alembic `command.check` ran in a read-only PostgreSQL transaction
on `stratum_test` at `0001_backend` and reported
`No new upgrade operations detected.` The bundle manifest and all seven
file digests matched the SHA-256 evidence committed at `d8df547`.

## Phase 4.3.1 manual verification

The user executed the live API requests with the genuine historical fixture
and independently inspected the resulting PostgreSQL records.

| Check | User-observed result |
|---|---|
| Create and retry | `POST /api/v1/predictions` returned 201. The identical keyed retry returned 200 with the same response body and all three IDs. |
| Model and estimates | Model `1.0.0`, equipment `equipment_13`. Mean thickness `152.1706085205078` and mean resistance `0.002884051762521267` matched the fixture exactly, in dataset units. |
| Input warnings | `ELEVATED_MISSINGNESS` and `EXTREME_SENSOR_VALUES`. The response reported 36 missing APC inputs, one extreme APC input and `calibrated_uncertainty: false`. |
| Stored records | One succeeded ingestion job, one associated wafer and one associated prediction. The owner and foreign keys matched. Both stored predictions matched the API response exactly. The wafer's `apc_inputs` JSONB held 110 fields. |
| Transaction-local RLS | After `COMMIT`, queries without a newly established owner scope returned zero visible records. |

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

- Remaining Phase 4.3 work includes history and cross-owner HTTP lookups, list filtering, malformed CSV and size limits, batch ordering and atomicity, measurement attachment, and explanations from stored inputs and the matching bundle.
- Later gates. Verify analytics denominators and missing groups, browser workflows and error states, replay repeat/resume, container startup, and independent inference in the deployment environment.

## LLM evaluation protocol
Create at least 12 labeled questions covering actual predictions, warning meaning, local attribution sign, final metrics, measured vs predicted distinction, small subgroup, unavailable units, absent data, no causal diagnosis, no acceptance decision, no confidence claim, prompt injection/foreign owner access. Build expected facts programmatically from authorized evidence; require numeric tolerance matching displayed precision and valid evidence IDs, correct abstention when missing, zero unsupported claims of causality/acceptance. Record per-case expected/actual, factual pass and citation pass, overall counts and failure examples. Human review of semantic claims; deterministic checks for numbers/IDs. Mock provider tests separate from actual LLM evaluation. Do not invent pass rates.
