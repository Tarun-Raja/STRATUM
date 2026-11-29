# REST API v1

The implemented routes cover health, authentication, and single-wafer prediction.
Registration returns `{id}` and requires a 12–128 character password.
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
| POST /api/v1/predictions | create one persisted prediction (201) or return an identical keyed result (200) |

## Single-wafer prediction (Phase 4.3.1)

Send JSON with an `Authorization: Bearer <access_token>` header. The optional
`Idempotency-Key` header accepts 1–255 characters and requires a nonblank value.
OpenAPI lists every required property of `WaferInputs` at `/openapi.json`.

| Request field | Accepted values |
|---|---|
| `inputs` | Exactly the 110 APC keys from the portable inference schema plus `equipment`. Each sensor accepts a finite JSON number or `null`. At least one sensor must have a value. Booleans, quoted numbers, duplicate names and extra fields yield 422. |
| `inputs.equipment` | Required key. A trimmed string of up to 255 characters (the database column limit), or `null`. Unknown equipment receives the engine warning. Null and whitespace-only values receive the missing-equipment warning. |
| `source_metadata` | Optional object. `namespace` and `source_wafer_id` together identify a source wafer. The encoded identity must fit 512 characters. Optional `lot`, `bat_id` and `machine` are strings. Supply `runstart` and `runend` as local ISO timestamps without timezone offsets. All metadata fields allow null. |

A 201 response commits one manual ingestion job, its wafer snapshot and the
versioned prediction. The body contains UUIDs `job_id`, `wafer_id`, and
`prediction_id` alongside the engine response.

| Response field | Meaning |
|---|---|
| `model_version`, `record_count`, `output_scale` | `"1.0.0"`, `1`, `"dataset_units"` |
| `records[0]` | `row_index: 0`, normalized `equipment`, `predictions`, and `warnings` |
| `records[0].predictions` | Finite positive `mean_thickness` and `mean_resistance` |
| `records[0].warnings` | `has_warning`, `codes`, `missing_apc_inputs`, `extreme_apc_inputs`, `constant_feature_deviations`, `previously_unobserved_features`, and `calibrated_uncertainty: false` |
| `interpretation` | The engine's engineering-review restriction on using estimates for wafer acceptance. Physical units are unverified. |

Within an owner, an identical keyed retry returns 200 with the original body
and IDs, including after an overlapping request commits. The comparison covers
normalized inputs and source metadata, independent of JSON member order.
Changed content under the same key gives 409 `idempotency_conflict`. A new
request claiming an already recorded source wafer gives 409 `source_conflict`.
Omitting both the header and source identity creates a distinct manual wafer
on each submission.

Errors use `{error:{code,message,details}}`. Authentication gives 401, invalid
input 422, an unavailable or busy runtime 503, database connection failure
503, and unexpected failures 500. A failed transaction releases its key and
rolls back its job, wafer and prediction.

### Manual verification with the historical fixture

From the repository root, run the configured backend in PowerShell.

```powershell
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a second PowerShell at the repository root, use a registered local account.
This writes one genuine prediction to that account in the configured application database.
The Python command serializes the 111 fixture fields directly.

```powershell
$base = 'http://127.0.0.1:8000'
if ((Invoke-RestMethod "$base/health/ready").status -ne 'ready') { throw 'Backend is not ready' }
$credential = Get-Credential -Message 'Enter your registered STRATUM email and password'
$loginBody = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
$login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body $loginBody
$headers = @{ Authorization = "Bearer $($login.access_token)"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$body = .\.venv-app\Scripts\python.exe -c "import json; from pathlib import Path; f=json.loads(Path('ml/artifacts/inference_fixture.json').read_text(encoding='utf-8')); print(json.dumps({'inputs': f['inputs']}, allow_nan=False))"
if ($LASTEXITCODE -ne 0) { throw 'Could not read the historical fixture' }
$post = @{ Uri = "$base/api/v1/predictions"; Method = 'Post'; Headers = $headers; ContentType = 'application/json'; Body = $body; UseBasicParsing = $true }
$first = Invoke-WebRequest @post
$retry = Invoke-WebRequest @post
if ($first.StatusCode -ne 201 -or $retry.StatusCode -ne 200 -or $first.Content -cne $retry.Content) { throw 'Create/retry mismatch' }
$result = $first.Content | ConvertFrom-Json
$expected = (Get-Content -Raw ml/artifacts/inference_fixture.json | ConvertFrom-Json).expected_predictions
foreach ($name in 'mean_thickness','mean_resistance') {
    $difference = [Math]::Abs($result.records[0].predictions.$name - $expected.$name)
    if ($difference -gt (1e-15 + 1e-10 * [Math]::Abs($expected.$name))) { throw "Fixture mismatch for $name" }
}
$result | ConvertTo-Json -Depth 8
```

## Proposed routes for later phases

| Method/path | Contract |
|---|---|
| GET /api/v1/models/current | engine.get_model_information(), expose only safe metadata |
| GET /api/v1/models/schema | portable input schema |
| GET /api/v1/models/template | CSV header only |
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
