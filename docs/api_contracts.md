# Proposed REST API v1

Phase 4.2 implements only the two health routes and three authentication routes
below. Registration returns `{id}` and requires a 12–128 character password.
Login returns `{access_token, token_type, expires_in}` and may return
`429` with `Retry-After`. The current-user route returns `{id, email, active,
created_at}`. Readiness reports the database schema and model checks and
returns `503` when either check fails.

All protected endpoints require authenticated owner. Use JSON except multipart uploads; consistent error body `{error:{code,message,details}}`, validation 422, unauthorized 401, not found/other owner's resource 404, conflict 409, oversized 413, unavailable model/provider 503. No stack traces or raw secrets. Paginated responses `{items,total,limit,offset}` default 50 max 200. OpenAPI generated from real Pydantic schemas; frontend types match actual contract.

| Method/path | Contract |
|---|---|
| GET /health/live | process alive |
| GET /health/ready | DB and trusted engine loaded, otherwise 503 |
| POST /api/v1/auth/register | email/password -> user id (201) |
| POST /api/v1/auth/login | email/password -> short-lived bearer token |
| GET /api/v1/auth/me | own user |
| GET /api/v1/models/current | engine.get_model_information(), expose only safe metadata |
| GET /api/v1/models/schema | portable input schema |
| GET /api/v1/models/template | CSV header only |
| POST /api/v1/predictions | single canonical inputs object + optional source metadata -> persisted wafer/prediction (201) |
| POST /api/v1/ingestion | multipart file, Idempotency-Key -> job and counts (201 or prior job on replay) |
| GET /api/v1/jobs/{id} | status, counts, errors |
| GET /api/v1/wafers | paginated filters date/equipment/job |
| GET /api/v1/wafers/{id} | inputs, prediction, warnings, optional measurements |
| GET /api/v1/wafers/{id}/explanation?top_n=10 | persisted input, matching bundle version -> actual explanation |
| POST /api/v1/wafers/{id}/measurement | optional measured fields and provenance, attach after prediction |
| GET /api/v1/analytics/{overview,quality,equipment} | owned data, counts and denominators, filters, null unavailable metrics |
| POST /api/v1/replay | approved local source identifier and batch limit -> replay job (202); no arbitrary paths |
| GET /api/v1/replay/{id} | state/progress |
| POST /api/v1/assistant | scope_type, scope_id, question -> answer, evidence references, limitations |

Inference responses use exact existing engine keys (`model_version`, `record_count`, `output_scale`, `records`, `predictions`, `warnings`); wrap with persisted IDs, no invented values. Error details should include original row index and column, bounded to first 50 errors. JWT signing secret from environment, strong password hashing (Argon2id or compatible implementation), expiry, rate-limit login, CORS explicit origin. Keep token in memory for initial MVP; logout clears it (no server revocation claim). No LLM tools with write privileges. Define precise schema in implementation and update this doc on deviations.
