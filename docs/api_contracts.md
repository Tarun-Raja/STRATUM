# REST API v1

The implemented routes cover health, authentication, single-wafer prediction,
batch CSV ingestion, job lookup, wafer exploration, physical metrology and the model contracts.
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
| GET /api/v1/wafers | paginated and filtered owned wafers with the latest stored prediction |
| GET /api/v1/wafers/{id} | one owned wafer, canonical inputs, prediction history, measurements and comparisons |
| POST /api/v1/wafers/{id}/measurement | attach one measurement (201) or replay the identical keyed result (200) |
| GET /api/v1/wafers/{id}/explanation | local TreeSHAP evidence for the latest stored prediction of an owned wafer |
| GET /api/v1/models/current | trusted loaded model's input contract, configuration and aggregate evidence |
| GET /api/v1/models/schema | portable JSON input schema for model 1.0.0 |
| GET /api/v1/models/template | downloadable header-only UTF-8 CSV in canonical model column order |

## Wafer Explorer and current model (Phase 4.3.3)

The three GET routes require a bearer token. The wafer routes read persisted
records and remain available during a model outage.

### GET /api/v1/wafers

| Query parameter | Contract |
|---|---|
| `limit` | Integer from 1 to 200, default 50. |
| `offset` | Integer from 0 to 2,147,483,647, default 0. |
| `equipment` | Optional exact, case-sensitive stored equipment value, 1–255 characters. Omission includes null equipment. |
| `job_id` | Optional ingestion job UUID. Unknown and other-owner jobs return an empty page. |
| `runstart_from` | Optional inclusive manufacturing run start. |
| `runstart_before` | Optional exclusive manufacturing run start. |

Supply time bounds as local `YYYY-MM-DDTHH:MM:SS`, optionally with one to six
fractional second digits. Source timezone is unverified, so date-only values,
offsets and `Z` are rejected. Combine filters with AND. Run starts with null
values are included when neither time bound is supplied and excluded when
either is supplied. If both bounds are present, the lower bound must precede
the upper bound.

The 200 body is `{items, total, limit, offset, output_scale}`.
`total` counts all matching owned wafers before pagination in the same database
snapshot. Results sort by `created_at` descending, then `id` descending.
No matches or an offset past the end gives an empty `items` array. Repeated
page requests can see newly ingested rows.

Each item has UUIDs `id` and `job_id`, the stored `source_record_key`,
nullable `source_wafer_id`, `source_row`, `lot`, `bat_id`, `equipment`,
`machine`, `slot`, `batchstart`, `batchend`, `runstart`, `runend`, and
the timezone-aware storage timestamp `created_at`. The four manufacturing
timestamps have no timezone suffix. Input snapshots are available in detail.

`latest_prediction` is null when absent. Otherwise it contains prediction
UUID `id`, `model_version`, `created_at`, `predictions` with
`mean_thickness` and `mean_resistance`, and `warnings` with `has_warning`
and `codes`. The selected prediction has the greatest `created_at`, then
the greatest `id` on a tie. Legacy array warning payloads have null values
for both summary fields.

### GET /api/v1/wafers/{id}

`id` is a wafer UUID. The 200 body has the same stored wafer fields,
`output_scale`, and the following collections and inputs.

| Field | Contract |
|---|---|
| `inputs` | The canonical 110 APC fields plus `equipment`, reconstructed from stored sensor JSON and the equipment column. Absent canonical sensors are returned as null. |
| `prediction_history` | All stored versions ordered by `created_at` descending, then `id` descending. Each entry has the same fields as the list summary with the full stored warnings payload, including all four warning counters and `calibrated_uncertainty: false` for current ingestion. Legacy arrays are preserved. |
| `measurements` | Existing physical records ordered by `received_at` descending, then `id` descending. Each has `id`, `job_id`, `mean_thickness`, `mean_resistance`, `thickness_quality`, `resistance_quality`, `stable_state`, `thickness_points`, `resistance_points`, `resistivity_points`, `received_at`, and `provenance`. The current schema allows at most one measurement per wafer. |
| `measurement_comparisons` | One entry per stored measurement in the same order, with nullable results for each target. See [physical metrology](#physical-metrology-phase-435). |

Empty histories are arrays. The `dataset_units` output scale applies to the
paired properties and their residuals and absolute errors. Measured fields
retain their stored values and provenance. Legacy nonfinite measured means
are serialized as null. Warnings are heuristic flags for reviewing model inputs.

### GET /api/v1/models/current

No query parameters. The 200 response uses only the verified bundle loaded
at startup. Its fields are:

| Field | Contract |
|---|---|
| `model_version`, `targets`, `output_scale`, `physical_unit_verified` | Loaded version, regression target names, `dataset_units` and `false`. |
| `input_requirements` | `required_columns` in canonical order, `apc_feature_count`, `apc_values` (`finite_number_or_null`), `equipment_values` (`string_or_null`), `unknown_equipment_policy`, `all_apc_missing_policy`, `unexpected_columns_policy`, `numeric_string_policy`, `duplicate_columns_policy`, and `missing_columns_policy`. |
| `target_configurations` | Per target, `name`, `algorithm`, `include_equipment`, `input_columns` and `missing_strategy`. |
| `final_evaluation` | Reserved chronological test `partition`, `sample_count`, and per-target `metrics` with `mae`, `rmse`, `r2`, `mape_percent`, `bias` (prediction minus measured value) and `non_positive_predictions`. Per-target `reference_baselines` have `name`, `mae` and `mae_improvement_percent`. |
| `final_evaluation.bootstrap` | Aggregate evaluation metric intervals or null. Includes `scope`, `primary_cluster`, `method`, `repetitions`, `confidence_level`, and candidate/reference `intervals` with `target`, `model`, `metric`, `point_estimate`, `lower`, `upper`, `valid_replicates` and `clusters`. The intervals describe aggregate test metrics conditional on the fitted models and resampling assumptions. |
| `global_explainability` | Aggregate development-population attribution or null. Includes `population`, `sample_count`, `method`, `interpretation_warning`, and up to ten published `top_features` per target. Each has `feature`, `mean_absolute_contribution`, `mean_signed_contribution` and `relative_importance_percent`. Contributions use dataset units and describe fitted model behavior. |
| `intended_use`, `prediction_time`, `limitations` | Academic engineering review, intended timing subject to operational verification, and limitations from the frozen evaluation. |

For version 1.0.0, `global_explainability` comes from Notebook 17's
final-refit TreeSHAP artifact, computed on 4,165 eligible combined development
records. The limitation referring to Notebook 15 applies to that earlier
study, which fitted models on the original training partition and explained
834 original validation records.

All three routes use the shared structured error body. Authentication gives
`401 unauthorized`. Invalid wafer parameters or UUIDs give `422
validation_error`. Unknown and other-owner wafer IDs give the same `404
not_found`. An unloaded model gives `503 model_unavailable` on model
information. Database connection failures give `503 database_unavailable`
and unexpected failures give `500 internal_error`.

### Verify existing wafer records with PowerShell 7

Run against the configured local backend with the existing demonstration
account. The walkthrough uses the existing 21 wafers and the 20-wafer
historical job. The login issues a token and each remaining request reads
existing records. [Live verification results](testing_report.md#phase-433-live-verification)

```powershell
& {
    $base = 'http://127.0.0.1:8000'
    $credential = Get-Credential -Message 'Enter your existing STRATUM email and password'
    if (-not $credential) { throw 'Login cancelled' }
    try {
        $login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body (
            @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
        )
        $headers = @{ Authorization = "Bearer $($login.access_token)" }
        $job = 'b7f3d172-b1f3-46ba-9cd8-f56e5f8d3fab'
        $page = Invoke-RestMethod "$base/api/v1/wafers" -Headers $headers
        $batch = Invoke-RestMethod "$base/api/v1/wafers?job_id=$job&limit=5&offset=5" -Headers $headers
        if ($page.total -ne 21 -or $batch.total -ne 20 -or $batch.items.Count -ne 5) { throw 'Unexpected wafer counts' }
        $item = $batch.items[0]
        $detail = Invoke-RestMethod "$base/api/v1/wafers/$($item.id)" -Headers $headers
        if ($detail.job_id -ne $job -or @($detail.inputs.PSObject.Properties).Count -ne 111 -or
            $detail.prediction_history.Count -ne 1 -or $detail.measurements.Count -ne 0) { throw 'Unexpected wafer detail' }
        $saved = $detail.prediction_history[0]
        if ($saved.id -ne $item.latest_prediction.id -or
            $saved.predictions.mean_thickness -ne $item.latest_prediction.predictions.mean_thickness -or
            $saved.predictions.mean_resistance -ne $item.latest_prediction.predictions.mean_resistance) { throw 'Prediction mismatch' }
        $model = Invoke-RestMethod "$base/api/v1/models/current" -Headers $headers
        if ($model.model_version -ne $saved.model_version -or $model.output_scale -ne 'dataset_units') { throw 'Unexpected model' }
        [pscustomobject]@{
            wafers = $page.total; historical_wafers = $batch.total; wafer = $detail.id
            prediction_versions = $detail.prediction_history.Count; measurements = $detail.measurements.Count
            model_version = $model.model_version; evaluation_samples = $model.final_evaluation.sample_count
        }
    } finally {
        Remove-Variable credential, login, headers -ErrorAction SilentlyContinue
    }
}
```

## Local TreeSHAP (Phase 4.3.4)

`GET /api/v1/wafers/{id}/explanation?top_n=10` requires a bearer token and
a wafer UUID. The optional `top_n` accepts a decimal integer written with
digits only, from 1 through 20 inclusive, and defaults to 10. The server reads
the complete stored 110-field APC snapshot and stored equipment. It selects
the prediction with greatest `created_at`, then greatest UUID on a tie,
from the same owner-scoped database snapshot. The database connection is
released before computation. Only the selected prediction is eligible, and
its version must match the loaded bundle before TreeSHAP runs. The returned
engine version must also match that prediction.
The route reads application records and takes its inputs and model from the
server. The trusted engine uses the final deployed refit from Notebook 17.

The 200 response has these top-level fields.

| Field | Contract |
|---|---|
| `wafer_id`, `prediction_id` | UUID strings identifying the selected wafer and exact stored prediction. |
| `model_version`, `top_n`, `output_scale` | The selected and loaded version, currently `1.0.0`, the requested count, and `dataset_units`. |
| `predictions` | Original persisted finite positive numbers keyed by `mean_thickness` and `mean_resistance`. |
| `warnings` | Genuine engine warnings recomputed from the stored inputs. Contains boolean `has_warning`, string array `codes`, integer counters `missing_apc_inputs`, `extreme_apc_inputs`, `constant_feature_deviations`, `previously_unobserved_features`, and `calibrated_uncertainty: false`. |
| `explanations` | Object with `mean_thickness` and `mean_resistance` members, each with the fields below. |
| `interpretation`, `interpretation_restrictions` | Engine interpretation string and an array of strings carrying engine restrictions and API limitations. |

| Per-target field | Contract |
|---|---|
| `target`, `method`, `output_scale`, `aggregation` | Target key, `XGBoost native TreeSHAP`, `Original dataset target scale`, and `Sum of transformed-feature attributions by originating raw input`. |
| `base_prediction`, `prediction` | Model base value and recomputed explained prediction. |
| `top_features` | Exactly `top_n` entries in the engine's descending absolute-contribution order, including its tie order. Each has `feature` (canonical originating input name), `input_value` (finite number, equipment string or null), `input_missing` (boolean), signed `contribution`, `absolute_contribution`, and `direction` (`increases_prediction`, `decreases_prediction` or `neutral`). |
| `total_feature_contribution`, `other_feature_contribution` | Signed total over all grouped features and signed total over omitted features. |
| `reconstructed_prediction`, `reconstruction_error` | Base plus the signed leading and omitted terms, and its absolute difference from the explained prediction. |
| `interpretation_warning` | Engine statement about model behavior and physical causality. |

Sensor and missingness-indicator contributions are summed under the same
input name. Equipment one-hot terms are summed under `equipment` for the
target that uses it. These sums are a post-hoc aggregation of transformed
TreeSHAP terms. The engine converts resistance back to its original dataset
target scale before aggregation. All numeric fields are finite and retain
the engine's precision. Signs describe changes in fitted model output
relative to the base prediction. The attributions have no physical causal
interpretation or engineering control recommendation. Verified physical
units are unavailable. Warnings are heuristic distribution flags and carry
no calibrated uncertainty. Predictions and explanations are for engineering
review. Wafer acceptance requires separate measured quality assessment.

The numerical limit is `atol + rtol * abs(reference)` in each target's
dataset units. The recomputed inference value must agree with the stored
value at `rtol=1e-10, atol=1e-15` (frozen inference fixture tolerance).
The explained value must match the stored value at
`rtol=1e-6, atol=1e-10` (engine explanation agreement tolerance).
Additive reconstruction must agree with both the explained and stored values
at `rtol=1e-5, atol=1e-10` (evaluated TreeSHAP tolerance). The reported
remainder, reconstruction, and absolute residual must agree with the
engine's arithmetic.

| HTTP | Error code | Condition |
|---|---|---|
| 401 | `unauthorized` | Missing or invalid bearer authentication. |
| 404 | `not_found` | Unknown or other-owner wafer. |
| 409 | `prediction_unavailable` | The visible wafer has no stored prediction. |
| 409 | `model_version_mismatch` | The loaded version differs from the selected prediction version. |
| 422 | `validation_error` | Invalid UUID or `top_n`. Details give the field location and validation type. |
| 500 | `explanation_invalid` | Invalid stored input snapshot or failed explanation integrity checks. |
| 500 | `internal_error` | Unexpected server failure. |
| 503 | `model_unavailable`, `model_busy`, `database_unavailable` | Model absent, shared inference slot occupied, or database unavailable. |

### Verify stored explanations with PowerShell 7

From the repository root, run this block against the local backend using the
existing demonstration account. It reads two previously persisted wafers
and saves both responses in Git-ignored `data/processed/`.
[Live verification results](testing_report.md#phase-434-live-verification)

```powershell
& {
    $base = 'http://127.0.0.1:8000'
    $credential = Get-Credential -Message 'Enter your existing STRATUM email and password'
    if (-not $credential) { throw 'Login cancelled' }
    function Assert-Close($actual, $expected, $rtol, $atol, $label) {
        if ($null -eq $actual -or $null -eq $expected -or -not [double]::IsFinite($actual) -or
            -not [double]::IsFinite($expected) -or
            [math]::Abs($actual - $expected) -gt ($atol + $rtol * [math]::Abs($expected))) {
            throw "Numerical check failed for $label"
        }
    }
    try {
        $login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body (
            @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
        )
        $headers = @{ Authorization = "Bearer $($login.access_token)" }
        $model = Invoke-RestMethod "$base/api/v1/models/current" -Headers $headers
        if ($model.model_version -ne '1.0.0') { throw 'Unexpected trusted model' }
        $waferIds = '410375aa-18d3-4a11-89d2-9329822956ef', 'a2d3b4a7-627e-4ebc-b602-df39959f52be'
        $exports = @{}
        foreach ($waferId in $waferIds) {
            $url = "$base/api/v1/wafers/$waferId"
            $detail = Invoke-RestMethod $url -Headers $headers
            $stored = $detail.prediction_history[0]
            $response = Invoke-WebRequest "$url/explanation?top_n=10" -Headers $headers
            $explanation = $response.Content | ConvertFrom-Json
            if ($explanation.wafer_id -ne $detail.id -or $detail.id -ne $waferId -or
                $explanation.prediction_id -ne $stored.id -or $explanation.model_version -ne $stored.model_version -or
                $explanation.model_version -ne $model.model_version -or
                $explanation.output_scale -ne 'dataset_units' -or $explanation.top_n -ne 10) {
                throw "Identity or scale mismatch for $waferId"
            }
            foreach ($target in 'mean_thickness', 'mean_resistance') {
                $evidence = $explanation.explanations.$target
                if ($evidence.top_features.Count -ne 10) { throw "Unexpected feature count for $target" }
                $expected = $stored.predictions.$target
                Assert-Close $explanation.predictions.$target $expected 1e-10 1e-15 $target
                Assert-Close $evidence.prediction $expected 1e-6 1e-10 $target
                $leading = 0.0
                foreach ($feature in $evidence.top_features) { $leading += $feature.contribution }
                Assert-Close $evidence.other_feature_contribution ($evidence.total_feature_contribution - $leading) 1e-12 1e-15 "$target remainder"
                $rebuilt = $evidence.base_prediction + $leading + $evidence.other_feature_contribution
                Assert-Close $rebuilt $evidence.reconstructed_prediction 1e-12 1e-15 "$target reconstruction"
                Assert-Close ([math]::Abs($evidence.prediction - $evidence.reconstructed_prediction)) $evidence.reconstruction_error 0 0 "$target residual"
                Assert-Close $rebuilt $evidence.prediction 1e-5 1e-10 $target
                Assert-Close $rebuilt $expected 1e-5 1e-10 $target
            }
            $exports[$waferId] = $response.Content
        }
        $short = Invoke-RestMethod "$url/explanation?top_n=1" -Headers $headers
        if ($short.top_n -ne 1 -or $short.prediction_id -ne $stored.id -or
            $short.explanations.mean_thickness.top_features.Count -ne 1 -or
            $short.explanations.mean_resistance.top_features.Count -ne 1) {
            throw 'Unexpected top_n=1 response'
        }
        $default = Invoke-RestMethod "$url/explanation" -Headers $headers
        if ($default.top_n -ne 10 -or $default.prediction_id -ne $stored.id -or
            $default.explanations.mean_thickness.top_features.Count -ne 10 -or
            $default.explanations.mean_resistance.top_features.Count -ne 10) {
            throw 'Unexpected default top_n response'
        }
        $invalid = Invoke-WebRequest "$url/explanation?top_n=21" -Headers $headers -SkipHttpErrorCheck
        $unknown = Invoke-WebRequest "$base/api/v1/wafers/$([guid]::NewGuid())/explanation" -Headers $headers -SkipHttpErrorCheck
        $anonymous = Invoke-WebRequest "$url/explanation" -SkipHttpErrorCheck
        if ($invalid.StatusCode -ne 422 -or ($invalid.Content | ConvertFrom-Json).error.code -ne 'validation_error' -or
            $unknown.StatusCode -ne 404 -or ($unknown.Content | ConvertFrom-Json).error.code -ne 'not_found' -or
            $anonymous.StatusCode -ne 401 -or ($anonymous.Content | ConvertFrom-Json).error.code -ne 'unauthorized') {
            throw 'Unexpected error contract'
        }
        Set-Content -LiteralPath 'data/processed/stratum-local-explanation.json' -Value $exports[$waferIds[0]] -Encoding utf8NoBOM
        Set-Content -LiteralPath 'data/processed/stratum-historical-explanation.json' -Value $exports[$waferIds[1]] -Encoding utf8NoBOM
        'Verified both wafers. Saved both responses under data/processed/.'
    } finally {
        Remove-Variable credential, login, headers -ErrorAction SilentlyContinue
    }
}
```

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

## Physical metrology (Phase 4.3.5)

### POST /api/v1/wafers/{id}/measurement

Use `Authorization: Bearer <token>` and `Content-Type: application/json`.
`id` is the persisted wafer UUID. Supply at least one measured mean.

| Request field | Contract |
|---|---|
| `measured_mean_thickness`, `measured_mean_resistance` | Finite positive JSON numbers representable as PostgreSQL doubles. Either can be omitted or null. Zero, negative values, booleans, strings and nonfinite values are invalid. |
| `provenance.source_type` | Required. `manual` for a supplied observation or `infineon_alcu` for an observation recorded in the historical dataset. |
| `provenance.source_reference` | Required. For `manual`, supply an observation identifier, such as a lab record identifier. For `infineon_alcu`, supply the exact identifier `apc_spc_AlCu_inputs_outputs.csv`. The service treats references as identifiers and does not open files. |
| `provenance.source_wafer_id` | Required for `infineon_alcu` and must exactly match the stored `source_wafer_id`, including case. Optional or null for `manual`. |
| `provenance.measured_at` | Optional or null. A supplied measurement event time in `YYYY-MM-DDTHH:MM:SS` with `Z` or an explicit `±HH:MM` offset and optionally one to six fractional digits. Stored and returned in UTC. Leave it null when the event time is unknown. |

Manual references and source wafer IDs contain 1 to 128 ASCII characters,
start with a letter or digit, and may then contain letters, digits, periods,
underscores and hyphens. Unexpected fields and duplicate JSON members at any
level are rejected. Provenance is submitter-supplied metadata. The historical
identity check establishes consistency with the stored wafer. The API does
not independently authenticate measurements or verify their source values.
Historical measurements describe recorded observations. Manufacturing start
and end times carry no measurement event-time semantics.

The **201** response has `id` (measurement UUID), `wafer_id`, `job_id`,
`measured_mean_thickness`, `measured_mean_resistance`, `provenance`,
`received_at` (database record creation time), and `output_scale`
(`dataset_units`). Unavailable values are null. A successful transaction
creates one succeeded `measurement` job and one observation. Job lookup
uses the returned job ID. The POST leaves APC snapshots and predictions in
their existing records and can run with the model offline.

Supply an optional `Idempotency-Key` of 1 to 255 characters with at least
one non-whitespace character. The owner-wide key covers the wafer UUID and
normalized request, including provenance. Identical keyed retries return
**200** with the original response. Omitted optional values and explicit
nulls are equivalent, as are timestamp offsets for the same UTC instant.
Without a key, creation uses a generated internal key. The existing unique
wafer constraint allows one immutable observation per persisted wafer, even
when it contains only one target. A new key or unkeyed submission for a wafer
that already has an observation conflicts, including a later attempt to add
a missing target. Concurrent submissions enforce the same rules. Source
references are provenance and the wafer constraint controls duplication.

| Status | Error code and condition |
|---|---|
| 401 | `unauthorized` for missing, invalid or expired bearer credentials. |
| 404 | `not_found` for an unknown or other-owner wafer. Both return `Wafer not found`. |
| 409 | `idempotency_conflict` for a used key with different normalized content, wafer or operation. `measurement_conflict` for an existing wafer observation submitted under a different key. |
| 422 | `validation_error` for malformed input, UUID or key. `measurement_source_mismatch` for a historical source identity that differs from the stored wafer identity. |
| 503 | `database_unavailable` for an operational database failure. |
| 500 | `internal_error` for an unexpected persistence or server failure. A failed write rolls back the new job and measurement together. |

### Comparisons in GET /api/v1/wafers/{id}

Each `measurement_comparisons` entry contains `wafer_id`, `measurement_id`,
`prediction_id`, `model_version`, `prediction_association` (always
`latest_persisted_prediction`), `mean_thickness`, and `mean_resistance`.
The comparison is calculated on read using the first entry in the same
response's `prediction_history` (latest `created_at`, then greatest UUID).
A later persisted prediction can change the comparison. Each response
identifies the exact prediction and model version used. With no prediction,
both prediction identity fields and both target comparisons are null.

For each paired target, the response contains `predicted_value`,
`measured_value`, `signed_residual` (measured minus predicted), `absolute_error`
(absolute residual), and `absolute_percentage_error` (absolute error divided
by the absolute measured value, multiplied by 100). The frozen evaluation's
research bias uses the opposite sign, prediction minus measured. A missing
target or nonpositive legacy observation has a null target comparison. If
percentage error exceeds the finite JSON numeric range, only that percentage
is null. All paired means, residuals and absolute errors use `dataset_units`.
Percentage error describes observed disagreement. Wafer acceptance, calibrated
confidence, verified physical units and process limits are outside this
contract. Input warnings and measured quality labels retain their own semantics.

### Live verification in PowerShell 7

The user verified this walkthrough on December 1, 2026 with the existing
demonstration account. The first valid POST attached the two genuine values for
`V612558718` in one observation (201). The identical retry returned 200, and
the zero-thickness request returned 422 `validation_error`. [Live results](testing_report.md#phase-435-live-verification)

Run the block from the repository root against the local backend. **The first
valid POST writes to the application database if the attachment has yet to be
created.** On the verified database, the same key returns the stored observation.
The extractor reads the original local CSV by exact `wafer_id` and prints
validated JSON without accessing the database.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $base = 'http://127.0.0.1:8000'
    $waferId = 'a2d3b4a7-627e-4ebc-b602-df39959f52be'
    $waferUrl = "$base/api/v1/wafers/$waferId"
    $credential = Get-Credential -Message 'Enter your existing STRATUM email and password'
    if (-not $credential) { throw 'Login cancelled' }

    function Assert-Close($actual, [double]$expected, $label) {
        if ($null -eq $actual -or -not [double]::IsFinite($actual) -or
            [math]::Abs($actual - $expected) -gt (1e-18 + 1e-12 * [math]::Abs($expected))) {
            throw "Numerical check failed for $label"
        }
    }

    try {
        $login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body (
            @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
        )
        $headers = @{ Authorization = "Bearer $($login.access_token)" }
        $before = Invoke-RestMethod $waferUrl -Headers $headers
        if ($before.id -cne $waferId -or $before.source_wafer_id -cne 'V612558718' -or
            $before.prediction_history.Count -ne 1) { throw 'Unexpected persisted wafer evidence' }
        $prediction = $before.prediction_history[0]
        if ($prediction.id -cne 'b2d06761-1d22-423f-bfb5-51dd5777e947' -or $prediction.model_version -cne '1.0.0' -or
            $prediction.predictions.mean_thickness -ne 150.79783630371094 -or
            $prediction.predictions.mean_resistance -ne 0.0029088386800140142) { throw 'Unexpected persisted prediction' }

        $body = ( & .\.venv-app\Scripts\python.exe -m scripts.extract_measurement --wafer-id $before.source_wafer_id ) -join "`n"
        if ($LASTEXITCODE -ne 0) { throw 'Historical extraction failed' }
        $source = $body | ConvertFrom-Json
        if ($source.provenance.source_wafer_id -cne $before.source_wafer_id -or
            $source.provenance.source_type -cne 'infineon_alcu' -or
            $source.provenance.source_reference -cne 'apc_spc_AlCu_inputs_outputs.csv' -or
            $null -ne $source.provenance.measured_at) { throw 'Unexpected historical provenance' }
        Write-Output $body

        $post = @{
            Uri = "$waferUrl/measurement"; Method = 'POST'; ContentType = 'application/json'; Body = $body
            Headers = $headers + @{ 'Idempotency-Key' = 'phase-435-V612558718-v1' }
        }
        # Application database write on first execution.
        $created = Invoke-WebRequest @post
        $expectedStatus = if ($before.measurements.Count -eq 0) { 201 } else { 200 }
        $saved = $created.Content | ConvertFrom-Json
        if ($created.StatusCode -ne $expectedStatus -or $saved.wafer_id -cne $waferId -or
            -not $saved.id -or -not $saved.job_id -or -not $saved.received_at -or
            $saved.output_scale -cne 'dataset_units' -or
            ($saved.provenance | ConvertTo-Json -Compress) -cne ($source.provenance | ConvertTo-Json -Compress)) {
            throw 'Unexpected attachment response'
        }
        $retry = Invoke-WebRequest @post
        if ($retry.StatusCode -ne 200 -or $retry.Content -cne $created.Content) { throw 'Keyed replay differed' }

        $updated = Invoke-WebRequest $waferUrl -Headers $headers
        $detail = $updated.Content | ConvertFrom-Json
        if ($detail.measurements.Count -ne 1 -or $detail.measurements[0].id -cne $saved.id -or
            $detail.measurements[0].job_id -cne $saved.job_id -or $detail.measurement_comparisons.Count -ne 1 -or
            $detail.output_scale -cne 'dataset_units' -or
            (ConvertTo-Json -InputObject $detail.prediction_history -Depth 10 -Compress) -cne
            (ConvertTo-Json -InputObject $before.prediction_history -Depth 10 -Compress) -or
            ($detail.inputs | ConvertTo-Json -Compress) -cne ($before.inputs | ConvertTo-Json -Compress)) {
            throw 'Stored evidence or observation count differed'
        }
        $pair = $detail.measurement_comparisons[0]
        if ($pair.wafer_id -cne $waferId -or $pair.measurement_id -cne $saved.id -or
            $pair.prediction_id -cne $prediction.id -or $pair.model_version -cne $prediction.model_version -or
            $pair.prediction_association -cne 'latest_persisted_prediction') { throw 'Unexpected comparison association' }
        foreach ($target in 'mean_thickness', 'mean_resistance') {
            $measured = $source."measured_$target"
            $predicted = $prediction.predictions.$target
            $residual = $measured - $predicted
            $absolute = [math]::Abs($residual)
            Assert-Close $saved."measured_$target" $measured "$target attachment"
            Assert-Close $detail.measurements[0].$target $measured "$target stored measurement"
            Assert-Close $pair.$target.predicted_value $predicted "$target prediction"
            Assert-Close $pair.$target.measured_value $measured "$target measurement"
            Assert-Close $pair.$target.signed_residual $residual "$target signed residual"
            Assert-Close $pair.$target.absolute_error $absolute "$target absolute error"
            Assert-Close $pair.$target.absolute_percentage_error (100 * $absolute / [math]::Abs($measured)) "$target APE"
        }

        $invalidBody = '{"measured_mean_thickness":0,"provenance":{"source_type":"manual","source_reference":"invalid-verification"}}'
        $invalid = Invoke-WebRequest "$waferUrl/measurement" -Method Post -Headers $headers `
            -ContentType 'application/json' -Body $invalidBody -SkipHttpErrorCheck
        if ($invalid.StatusCode -ne 422 -or ($invalid.Content | ConvertFrom-Json).error.code -cne 'validation_error') {
            throw 'Expected 422 validation_error for zero thickness'
        }
        $created.Content | Set-Content 'data/processed/phase-435-measurement-V612558718.json' -Encoding utf8NoBOM
        $updated.Content | Set-Content 'data/processed/phase-435-wafer-detail-V612558718.json' -Encoding utf8NoBOM
        "Verified measurement $($saved.id), creation status $($created.StatusCode), replay 200, invalid request 422."
    } finally {
        Remove-Variable credential, login, headers, post -ErrorAction SilentlyContinue
    }
}
```

The user's read-only PostgreSQL checks confirmed the following counts before
the walkthrough and after creation, keyed replay and the invalid request.

| Table | Before | Observed after |
|---|---:|---:|
| `ingestion_jobs` | 2 | 3 |
| `wafers` | 21 | 21 |
| `predictions` | 21 | 21 |
| `measurements` | 0 | 1 |

## Observed quality evidence (Phase 4.5.1A)

`POST /api/v1/wafers/{id}/quality-observation` accepts an authenticated owner's recorded observations. The JSON body requires `provenance` and at least one non-null value from `quality_thickness`, `quality_resistance`, `quality_resistivity`, `quality_overall` (each `good` or `bad`) and `stable_state` (`stable` or `unstable`). Omitted fields are returned as null. This write is immutable even for partial evidence.

Supply `Idempotency-Key` to replay the original receipt. Creation returns 201, an identical keyed retry returns 200, and conflicting retries or second attachments return 409. Authentication, ownership, duplicate-key checks and validation use the existing error envelope. `GET /api/v1/wafers/{id}` adds nullable `quality_observation` containing the stored POST response. Historical uploads still ignore labels and targets. [Detailed provenance, receipt and errors](quality_evidence.md#attachment-and-retrieval) · [Genuine request and retrieval procedure](deployment_guide.md#phase-451a-user-verification) ? [Live acceptance](testing_report.md#phase-451a-live-acceptance)

## Operational analytics (Phase 4.5.1B)

| Method/path | Response |
| --- | --- |
| GET /api/v1/analytics/overview | Effective filters, owner cohort metadata, coverage and counts by persisted ingestion channel. |
| GET /api/v1/analytics/quality | Effective filters, detailed coverage, selected model versions, recorded quality and independent stability, input warnings, paired errors, bounded manufacturing buckets and Wafer Explorer references. |

Both routes accept `equipment`, `runstart_from`, `runstart_before`, `model_version` and `ingestion_source`. Quality also accepts `trend_interval`, `trend_limit` and `investigation_limit`. The routes require bearer authentication, return 200 for empty cohorts and support 401, 422, 503 and the shared redacted 500 envelope. All data belongs to the authenticated owner, and responses are marked `Cache-Control: no-store`. The PostgreSQL snapshot is read-only and works during a model outage. [Exact filters, response fields, denominators and semantics](operational_analytics.md) · [Read-only user verification](deployment_guide.md#phase-451b-user-verification)

## Phase 4.5.1C frontend integration

The browser reads the detailed analytics response for monitoring and uses the overview response for ingestion-channel composition. Each request has its own snapshot and effective filters. The browser retains manufacturing filter bounds as source-clock strings. It multiplies `Proportion.proportion` by 100 for display and uses `mape_percent` as already expressed in percent. Matched comparisons use `paired_predicted_mean`, `paired_measured_mean` and the shared paired count.

Wafer Explorer displays `quality_observation` and submits a reviewed body with an idempotency key. An uncertain retry sends the same body and key. The browser reads wafer detail again after a successful receipt and offers a detail recheck for both conflict codes. [Browser verification](deployment_guide.md#phase-451c-browser-verification)

## Equipment Analytics backend (Phase 4.5.2A)

`GET /api/v1/analytics/equipment` returns owner-scoped equipment inventory and bounded group summaries from persisted evidence. Its response contains `filters`, `cohort`, `inventory`, `groups` and `drill_down`. It accepts the common operational cohort filters plus `group_limit` and `group_offset`. Empty results are HTTP 200. Authentication, structured errors, cache control and read-only snapshot semantics match Quality Monitoring. Phase 4.5.2A is complete and accepted. [Exact contract](equipment_analytics.md) · [Owner acceptance](testing_report.md#phase-452a-live-api-acceptance)

## Proposed routes for later phases

| Method/path | Contract |
|---|---|
| POST /api/v1/replay | approved local source identifier and batch limit -> replay job (202); no arbitrary paths |
| GET /api/v1/replay/{id} | state/progress |
| POST /api/v1/assistant | scope_type, scope_id, question -> answer, evidence references, limitations |

Inference responses use exact existing engine keys (`model_version`, `record_count`, `output_scale`, `records`, `predictions`, `warnings`); wrap with persisted IDs, no invented values. Error details should include original row index and column, bounded to first 50 errors. JWT signing secret from environment, strong password hashing (Argon2id or compatible implementation), expiry, rate-limit login, CORS explicit origin. Keep token in memory for initial MVP; logout clears it (no server revocation claim). No LLM tools with write privileges. Define precise schema in implementation and update this doc on deviations.
