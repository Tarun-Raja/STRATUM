# REST API v1

The implemented routes cover health, authentication, single-wafer prediction,
batch CSV ingestion, job lookup and the portable model input contract.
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
| POST /api/v1/ingestion | upload one CSV file, return the job and ordered predictions (201 or 200 on keyed replay) |
| GET /api/v1/jobs/{id} | own job ID, source type, status, record/success/failure counts and bounded error summary |
| GET /api/v1/models/schema | portable JSON input schema for model 1.0.0 |
| GET /api/v1/models/template | downloadable header-only UTF-8 CSV in canonical model column order |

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

## Batch CSV ingestion (Phase 4.3.2)

All four new routes require the existing bearer token. Upload a single multipart
field named `file`. Query parameter `format` defaults to `prediction`. Select
`historical` explicitly for the original AlCu title row and SPC columns.

| Input | Contract |
|---|---|
| CSV | UTF-8 with optional BOM, comma or semicolon, normal CSV quoting. Header order is flexible. Duplicate, missing and unexpected column names fail validation. Blank data rows fail the field-count check. |
| Model columns | All 110 APC names and `equipment` are required. Sensor cells accept finite decimal/scientific notation or blank. At least one APC value must be present per row. Blank and unfamiliar equipment retain the engine's warnings. |
| Optional manufacturing columns | `wafer_id`, `bat_id`, `lot`, `machine`, `slot`, `batchstart`, `batchend`, `runstart`, `runend`. Identifiers and slot retain text values. Dates use local ISO timestamps without timezone offsets. |
| Historical format | Exact initial title `apc_spc_AlCu_inputs_outputs`, followed by the header. Recognizes `RAW_VALUE_1…17`, `RAW_VALUE_r_1…17`, `RAW_VALUE_t_1…17`, `mean_thickness`, `mean_resistance`, `stable_state`, and the four `quality_` fields (thickness, resistance, resistivity, overall). Their cells are ignored. No measurement records or quality classifications are produced. |
| Limits | `STRATUM_UPLOAD_MAX_BYTES` defaults to 10485760 and `STRATUM_UPLOAD_MAX_ROWS` to 2000. The incoming multipart stream also has a total byte cap of the file limit plus 64 KiB for framing. |
| Identity | With a source wafer ID, the key uses the query parameter `namespace` and that ID. The default namespace is `csv` for prediction format and `infineon-alcu` for historical format. Without an ID, the key uses the exact file SHA-256 and original one-based data-row number. |

The optional `Idempotency-Key` header follows the single-prediction limits.
For the same owner and key, identical file bytes, format and effective namespace
return the original job and body (200). File name does not affect the match.
Changed bytes or options return 409. Under another key, any existing owned
source identity gives 409 and rolls back the entire batch. Duplicate IDs within
one file give 422. An omitted key gets an internal UUID.

One successful upload commits one job and one wafer/prediction pair per data
row. The 201 response has `job_id`, `status`, `record_count`, `succeeded_count`,
`failed_count`, `model_version`, `output_scale`, `interpretation` and ordered
`records`. Each record includes `wafer_id`, `prediction_id`, one-based
`source_row`, zero-based engine `row_index`, normalized equipment, both
predicted properties and the complete engine warnings. Output is in dataset units.

CSV diagnostics are in `error.details.errors`, with `row`, `column`, `code`
and a safe `message`. Row numbers count data records, including a malformed
record, after the title/header. File/header issues have a null row. Record-wide
issues have a null column. At most 50 issues are returned and `truncated` marks
additional issues. Invalid CSV returns 422, configured size/count violations 413,
model busy/unavailable or database connection failure 503, and unexpected
inference/persistence failures 500. Rejected uploads roll back the job claim
and all rows. Job lookup returns 404 for absent or other-owner IDs.

### Verify a genuine CSV upload with PowerShell

Use PowerShell 7 from the repository root. For local application verification,
apply the new revision before starting the updated server. This command is for
the operator's application environment. Automated tests use `stratum_test`.

```powershell
.\.venv-app\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv-app\Scripts\python.exe -m alembic -c backend/alembic.ini upgrade head
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a second PowerShell 7 terminal, generate the first 20 distinct source wafers.
The local extractors write only to Git-ignored `data/processed/`. The first
submission below assumes these source identities are new to the account and
namespace. Repeating the whole example after success replays the fixed key.

```powershell
$py = '.\.venv-app\Scripts\python.exe'
& $py -m scripts.extract_csv --format historical --rows 20
if ($LASTEXITCODE) { throw 'Historical extraction failed' }
& $py -m scripts.extract_csv --format prediction --rows 20
if ($LASTEXITCODE) { throw 'Prediction-only extraction failed' }
$csv = Get-Item 'data/processed/stratum-historical-20.csv'
$base = 'http://127.0.0.1:8000'
if ((Invoke-RestMethod "$base/health/ready").status -ne 'ready') { throw 'Backend is not ready' }
$credential = Get-Credential -Message 'Enter your registered STRATUM email and password'
$loginBody = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
$login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body $loginBody
$auth = @{ Authorization = "Bearer $($login.access_token)" }
$upload = @{
    Uri = "$base/api/v1/ingestion?format=historical"
    Method = 'Post'
    Headers = $auth + @{ 'Idempotency-Key' = 'historical-20-verification-v1' }
    Form = @{ file = $csv }
}
$first = Invoke-WebRequest @upload
$retry = Invoke-WebRequest @upload
if ($first.StatusCode -ne 201 -or $retry.StatusCode -ne 200 -or $first.Content -cne $retry.Content) {
    throw "Expected a fresh 201 and identical 200 replay. Received $($first.StatusCode) and $($retry.StatusCode)."
}
$result = $first.Content | ConvertFrom-Json
$job = Invoke-RestMethod "$base/api/v1/jobs/$($result.job_id)" -Headers $auth
if ($job.status -ne 'succeeded' -or $job.succeeded_count -ne 20 -or $job.failed_count -ne 0) { throw 'Job mismatch' }
$job
$saved = 'data/processed/stratum-historical-20-response.json'
Set-Content -LiteralPath $saved -Value $first.Content -Encoding utf8NoBOM
& $py -m scripts.verify_batch $csv.FullName $saved
if ($LASTEXITCODE) { throw 'Direct inference comparison failed' }
```

The final command runs the trusted engine locally on each source row and
checks row association, both properties, equipment, all warnings and model
interpretation. It needs the local 1.0.0 bundle.

## Proposed routes for later phases

| Method/path | Contract |
|---|---|
| GET /api/v1/models/current | engine.get_model_information(), expose only safe metadata |
| GET /api/v1/wafers | paginated filters date/equipment/job |
| GET /api/v1/wafers/{id} | inputs, prediction, warnings, optional measurements |
| GET /api/v1/wafers/{id}/explanation?top_n=10 | persisted input, matching bundle version -> actual explanation |
| POST /api/v1/wafers/{id}/measurement | optional measured fields and provenance, attach after prediction |
| GET /api/v1/analytics/{overview,quality,equipment} | owned data, counts and denominators, filters, null unavailable metrics |
| POST /api/v1/replay | approved local source identifier and batch limit -> replay job (202); no arbitrary paths |
| GET /api/v1/replay/{id} | state/progress |
| POST /api/v1/assistant | scope_type, scope_id, question -> answer, evidence references, limitations |

Inference responses use exact existing engine keys (`model_version`, `record_count`, `output_scale`, `records`, `predictions`, `warnings`); wrap with persisted IDs, no invented values. Error details should include original row index and column, bounded to first 50 errors. JWT signing secret from environment, strong password hashing (Argon2id or compatible implementation), expiry, rate-limit login, CORS explicit origin. Keep token in memory for initial MVP; logout clears it (no server revocation claim). No LLM tools with write privileges. Define precise schema in implementation and update this doc on deviations.
