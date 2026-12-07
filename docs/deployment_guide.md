# Deployment guide

## Phase 4.5.1A user verification

The user completed this procedure on December 8, 2026. The accepted application database reached revision `0003_quality_observations`. The steps below document the initial upgrade and first attachment. To review the accepted wafer, use authenticated GET requests for its existing observation and job. [Live acceptance](testing_report.md#phase-451a-live-acceptance)

Run these steps from the repository root in PowerShell 7 after accepting the code for live verification. Use the existing local PostgreSQL instance and the account that owns the historical wafer. Stop the backend while backing up and migrating. Keep the dump outside the repository and restrict access to it. The commands assume matching PostgreSQL client tools are on PATH.

### 1. Back up the application database

Use a database backup role that can read every owner's rows under forced RLS, for example the local PostgreSQL administrator. Supply its password at the PostgreSQL prompt. This is distinct from the STRATUM web login. A successful custom archive includes the schema, users and all owners' data. The following also reads the entire archive back through `pg_restore` without connecting it to a database.

```powershell
$ErrorActionPreference = 'Stop'
$backupRole = Read-Host 'PostgreSQL backup role'
$backupDir = Join-Path $env:LOCALAPPDATA 'STRATUM\backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$archive = Join-Path $backupDir ("stratum-before-451a-{0}.dump" -f [guid]::NewGuid())
pg_dump -h 127.0.0.1 -p 5432 -U $backupRole -W -d stratum -Fc -f $archive
if ($LASTEXITCODE -ne 0) { throw 'Backup failed. Stop before migration.' }
pg_restore --list $archive | Select-String 'TABLE DATA'
if ($LASTEXITCODE -ne 0) { throw 'Backup inventory failed' }
pg_restore --file=NUL $archive
if ($LASTEXITCODE -ne 0) { throw 'Backup archive read failed' }
Get-FileHash -Algorithm SHA256 $archive
```

Keep the archive path and digest. The application downgrade guard rejects normal-database downgrades. For recovery, restore the backup into a separate recovery database, verify its contents and coordinate any cutover. Restoring the pre-migration backup also returns data to the backup time.

### 2. Apply the migration and check readiness

Confirm the configured application connection matches the database just backed up. This command uses the same configuration resolution as Alembic, without displaying credentials.

```powershell
$py = '.\.venv-app\Scripts\python.exe'
& $py -c "from backend.app.config import PRODUCTION_ENV,environment,database_settings; u=database_settings(environment(PRODUCTION_ENV)).url; assert (u.host,u.port,u.database,u.username,dict(u.query))==('127.0.0.1',5432,'stratum','stratum_app',{}), 'Unexpected application connection'; print('Verified configured local application target')"
if ($LASTEXITCODE -ne 0) { throw 'Check the application configuration' }
& $py -m alembic -c backend/alembic.ini current
if ($LASTEXITCODE -ne 0) { throw 'Could not read application revision' }
```

For the first upgrade, confirm the displayed revision is `0002_batch_metadata`. Apply the specific new revision, confirm the resulting revision, then start the backend.

```powershell
& $py -m alembic -c backend/alembic.ini upgrade 0003_quality_observations
if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
& $py -m alembic -c backend/alembic.ini current
if ($LASTEXITCODE -ne 0) { throw 'Revision check failed' }
& $py -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a second PowerShell 7 terminal at the repository root, run the remaining blocks in order in the same session.

```powershell
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:8000'
$ready = Invoke-RestMethod "$base/health/ready"
if ($ready.status -ne 'ready' -or !$ready.database -or !$ready.model) { throw 'Readiness failed' }
```

### 3. Select the owned historical wafer and inspect its genuine request

This procedure uses the previously verified application UUID for `V612558718`. It verifies the response against that source ID, namespace and the existing physical observation before preparing a write. A 404 means this login cannot see that record. If verifying a different database, select the genuine historical wafer in the authenticated Wafer Explorer and use that wafer's actual UUID and source ID together. `V612515011` was previously verified under UUID `df6613e1-e507-42b3-9dd8-9215b2981f80`.

```powershell
$waferId = 'a2d3b4a7-627e-4ebc-b602-df39959f52be'
$sourceId = 'V612558718'
$waferUrl = "$base/api/v1/wafers/$waferId"
$credential = Get-Credential -Message 'Enter the owning STRATUM email and password'
if (!$credential) { throw 'Login cancelled' }
$loginBody = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
$login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body ($loginBody | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.access_token)" }
Remove-Variable loginBody, login, credential
$before = Invoke-RestMethod $waferUrl -Headers $headers
$expectedKey = 'source:["infineon-alcu","' + $sourceId + '"]'
if ($before.id -cne $waferId -or $before.source_wafer_id -cne $sourceId -or
    $before.source_record_key -cne $expectedKey -or $before.measurements.Count -ne 1 -or
    !$before.prediction_history.Count -or $before.PSObject.Properties.Name -cnotcontains 'quality_observation') {
    throw 'Unexpected wafer, source, physical measurement, prediction or schema'
}
if ($null -ne $before.quality_observation) { throw 'Quality already exists. Inspect the existing receipt.' }

$body = (& .\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id $sourceId) -join [Environment]::NewLine
if ($LASTEXITCODE -ne 0) { throw 'Original dataset extraction failed' }
$source = $body | ConvertFrom-Json
if ($source.provenance.source_wafer_id -cne $sourceId -or
    $source.provenance.source_type -cne 'infineon_alcu' -or
    $source.provenance.source_reference -cne 'apc_spc_AlCu_inputs_outputs.csv' -or
    $null -ne $source.provenance.measured_at) { throw 'Unexpected source provenance' }
$body
```

Inspect all five extracted fields and the provenance before proceeding. A read-only check for either wafer can also be run independently with `.\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id V612515011` or with `V612558718`.

### 4. Explicitly submit, retrieve and compare

Run the next block only to create the immutable observation. The first POST creates the job and record. If the network reply is lost, retry the same `$request` with the same key and body. A successful retry returns 200. Keep the original key for any later replay.

```powershell
$request = @{
    Uri = "$waferUrl/quality-observation"
    Method = 'Post'
    Headers = $headers + @{ 'Idempotency-Key' = "phase-451a-$sourceId-v1" }
    ContentType = 'application/json'
    Body = $body
}
$created = Invoke-WebRequest @request
if ($created.StatusCode -ne 201) { throw 'Expected first creation to return 201' }
$saved = $created.Content | ConvertFrom-Json
function JsonValue($value) { ConvertTo-Json -InputObject $value -Depth 50 -Compress }
if ($saved.wafer_id -cne $waferId -or !$saved.id -or !$saved.job_id -or !$saved.received_at) {
    throw 'Missing receipt identity or receipt time'
}
foreach ($field in $source.PSObject.Properties.Name) {
    if ((JsonValue $source.$field) -cne (JsonValue $saved.$field)) { throw "Receipt differs at $field" }
}
$after = Invoke-RestMethod $waferUrl -Headers $headers
if ((JsonValue $after.quality_observation) -cne (JsonValue $saved)) { throw 'Stored receipt differs' }
foreach ($field in $before.PSObject.Properties.Name) {
    if ($field -ne 'quality_observation' -and (JsonValue $before.$field) -cne (JsonValue $after.$field)) {
        throw "Prior wafer evidence changed at $field"
    }
}
$retry = Invoke-WebRequest @request
if ($retry.StatusCode -ne 200 -or $retry.Content -cne $created.Content) { throw 'Keyed retry differed' }
$job = Invoke-RestMethod "$base/api/v1/jobs/$($saved.job_id)" -Headers $headers
if ($job.source_type -ne 'quality' -or $job.status -ne 'succeeded' -or
    $job.record_count -ne 1 -or $job.succeeded_count -ne 1) { throw 'Unexpected quality job' }
"Verified wafer $waferId, observation $($saved.id), job $($saved.job_id), creation 201, replay 200."
Remove-Variable headers, request
```

Record the UUIDs, HTTP statuses, comparison outcome and readiness result for acceptance. The procedure performs one application evidence write plus its keyed replay. A second new-key submission is unnecessary. The migration round trip and schema drift verification belong exclusively to the isolated test database.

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
