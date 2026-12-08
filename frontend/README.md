# STRATUM frontend

The frontend includes the six-chapter public research site, authentication, Overview, Research, Virtual Metrology, Wafer Explorer, Model Analytics and Quality Monitoring. Phase 4.5.1C and the full Quality Monitoring phase were accepted on December 8, 2026 following genuine browser verification. Phase 4.5.2, Equipment Analytics, is next. [Browser acceptance](../docs/testing_report.md#phase-451c-live-browser-acceptance)

## Local setup

This frontend targets Node.js 24.x and npm 11.x. The lockfile was generated with Node.js 24.14.0 and npm 11.9.0 on Windows. Use current Chromium, Firefox or Safari versions with support for CSS colour mixing and AbortSignal composition.

Start the existing backend from the repository root after preparing the local PostgreSQL database, Alembic revision `0003_quality_observations`, trusted bundle 1.0.0 and backend `.env`. Perform first-time setup using the backend instructions. [Backend setup](../backend/README.md)

```powershell
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a separate terminal at the repository root, run the frontend.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev -- --port 5173 --strictPort
```

Open `http://127.0.0.1:5173/`. Vite proxies `/api/v1/` and `/health/` to port 8000. No frontend environment file is required locally. For a custom API origin, copy `.env.example` to `.env.local` and set `VITE_API_BASE_URL` to the HTTPS origin, or HTTP on loopback. The value is public build configuration. For cross-origin access, the backend must allow the exact frontend origin. The current backend does not expose Retry-After to cross-origin JavaScript, so the client can only show the server wait duration when the header is available. The same-origin proxy preserves it.

## Quality Monitoring

The authenticated `/app/quality` route reads `GET /api/v1/analytics/quality` for coverage, quality and stability, paired prediction performance, manufacturing trends, warnings and bounded high-error references. `GET /api/v1/analytics/overview` adds ingestion-channel counts from a separate snapshot. Coverage values show counts, denominators and fractions formatted as percentages. MAPE is formatted directly from `mape_percent`. Operational metrics use original dataset units and link to Wafer Explorer for individual evidence.

**Apply filters** writes the cohort, trend and investigation controls to the URL. Model and equipment identifiers are exact, and manufacturing date bounds use the source clock with inclusive start and exclusive end. Superseded reads are aborted and their responses ignored. **Refresh evidence** reads both endpoints again. A failed channel request has its own retry. Persisted analytics can be read during a model outage.

Matched means and bucket counts use native bar charts with accessible labels and a keyboard-accessible data table. The table also exposes independently summarized predicted and measured populations. Investigation links target the stored wafer UUID. The paired version count comes from the detailed response. Where the API supplies only a subset of the paired version identifiers through investigation, the interface discloses that boundary.

The Wafer Explorer **Quality Evidence** tab uses the nullable `quality_observation` receipt and the existing `POST /api/v1/wafers/{id}/quality-observation` contract. An open slot allows a manual entry with an explicit manual or historical provenance selection and a confirmation of the immutable attachment. The request can retain its payload and idempotency key for an uncertain retry within the authenticated session. The saved record is read from wafer detail after submission. [API semantics](../docs/operational_analytics.md) · [Quality evidence provenance](../docs/quality_evidence.md) · [Owner verification and screenshot checkpoints](../docs/deployment_guide.md#phase-451c-browser-verification)

## Live Model Analytics verification

1. Use the existing migrated database, account and trusted model bundle. Start FastAPI and Vite with the local setup commands above. In an installed frontend, start Vite directly. Check `Invoke-RestMethod http://127.0.0.1:8000/health/ready` for both database and model readiness.
2. Visit `http://127.0.0.1:5173/app/models` and sign in with the existing account. Open DevTools Network and select the successful **GET /api/v1/models/current**. Compare its Response tab with the page. The overview should identify version **1.0.0**, both XGBoost targets, original dataset units, unverified physical units and **1,042** reserved-test observations. The workflow only reads model information after authentication.
3. Open **Mean thickness → Inspect performance** and enable **Show exact values**. Match the five metrics, reference MAE and percentage improvement against the response and table below. Switch **Target** to **Mean resistance**. The chart rescales for that target. The supplementary resistance Equipment Mean MAE is `0.000038136842002865735` (about 36.4449% reduction against this alternative).

| Loaded bundle evidence | Thickness | Resistance |
| --- | ---: | ---: |
| Configuration | XGB-4 | RES-XGB-2 |
| MAE | 1.1935546087907907 | 2.4237906652058367e-5 |
| RMSE | 1.5554220973663535 | 3.2328871924355e-5 |
| MAPE (%) | 0.7861786268677532 | 0.8362032646051081 |
| R² | 0.5839070531214829 | 0.5701504703401694 |
| Bias, prediction minus observation | −0.03479677441917672 | +6.615650541186738e-6 |
| Prespecified reference | Equipment Mean | Global Mean |
| Reference MAE | 1.960416778374162 | 4.011832969148879e-5 |
| Relative MAE reduction (%) | 39.11730291450348 | 39.58395865817788 |

4. Under **Bootstrap uncertainty**, the **versioned research** paired 95% interval is 35.948419356613–42.179053824968065% for thickness and 35.82396831695777–43.14984843416009% for resistance. Both use 2,000 paired resamples of 590 lots. Expand the aggregate intervals and compare their point estimates, bounds and valid replicate counts directly with **final_evaluation.bootstrap** in the API response.
5. Open **Explainability**, select each target and switch between normalized share and mean absolute contribution. The API reports **Native XGBoost TreeSHAP**, **4,165 eligible combined-development observations** and **T_DEP1_PROCESS** first in both rankings. Its mean absolute contribution is `0.7324053797185903` for thickness and `0.000014378217373183064` for resistance. Shares are `13.032520326685933%` and `12.476550673337474%`. Expand the comparison for the versioned APC-only result, eight shared top-ten features and Spearman ρ = `0.8924599328269053` across 110 inputs.
6. In **Configuration**, verify 111 request columns, 110 thickness inputs without equipment and 111 resistance inputs including equipment against the API. The versioned research supplies transformed widths **157 / 173**, boosting rounds **820 / 837**, and saved preprocessing details. Confirm thickness retains its target scale during fitting and resistance predictions undergo inverse transformation.
7. Open **Experiments**, **Methodology** and **Error analysis**. These are labeled historical evidence for version 1.0.0. Check initial training/validation/purge/test counts **3,331 / 834 / 1 / 1,042**, five outer folds, and final refit size **4,165**. In property-specific measured quality, thickness has zero bad observations with unavailable errors. Resistance has five, flagged as a small group.
8. Inspect both themes and a narrow viewport. Follow a target link with the keyboard and use browser Back to revisit the previous section. Report any disagreement with the response or layout. User acceptance remains open.

The field mapping and chart semantics are documented in the [evidence inventory](../docs/model_analytics.md). Run `node scripts/model-evidence.mjs --check` from `frontend/` to verify the versioned projection. Running the script without the flag regenerates the allowlisted JSON. Browser review uses synthetic sessions. To create screenshots set `STRATUM_ANALYTICS_CAPTURE=1` for Playwright. With an existing offline handler response in `.visual-review/model-analytics/current-model.json`, `STRATUM_ANALYTICS_RECORDED=1` uses that payload for the analytics test.

## Live Virtual Metrology demonstration

1. Start or reuse FastAPI on port 8000 using the command above. Check that `Invoke-RestMethod http://127.0.0.1:8000/health/ready` reports `ready`. Start Vite on port 5173 using the command above.
2. Open `http://127.0.0.1:5173/login`, sign in to your existing demonstration account, and open **Virtual Metrology** from the workspace navigation.
3. In **Single Wafer**, select **Choose JSON file** and open `ml/artifacts/inference_fixture.json` from the repository root. The model 1.0.0 fixture is a historical development observation with 74 populated and 36 missing APC values. The editor reads the local file and sends only the 110 APC fields and equipment. Expected predictions stored in the fixture are ignored. A successful import shows the filename and import status, including whether inputs have been edited. A failed replacement retains the prior file and current inputs. **Remove file** clears the file association and keeps the parameters. **Reset inputs** clears the editor.
4. Click **Run prediction**. Inspect both estimates in dataset units, the model version, equipment, warnings and the persisted wafer, prediction and job IDs. If the request outcome is uncertain, **Retry previous submission** sends the original snapshot with the same idempotency key. Retry state lasts while this page is open. Review the outcome before starting a new attempt after navigating away or reloading.
5. In **Batch CSV**, choose **Prediction format** and upload `data/processed/stratum-metrology-demo.csv` if it is available locally and has never been submitted to this account. This Git-ignored demonstration file uses the same development observation with a fresh application demonstration identifier. **Download CSV template** retrieves the authenticated header-only template. If the file is unavailable or already used, generate a fresh file using the command below. Avoid re-uploading historical records already ingested into this account.
6. Click **Upload and predict**. Inspect the saved count and the ordered prediction records. Expand row warnings and IDs. Select **Get job details** to read the persisted job. Historical format accepts the original AlCu title and header, and ignores recorded targets and quality columns. The server controls upload limits and returns row and column diagnostics.

To produce a fresh prediction-format demonstration file, run from the repository root. This creates a local CSV only.

```powershell
@'
import csv
import json
from pathlib import Path
from uuid import uuid4

inputs = json.loads(Path("ml/artifacts/inference_fixture.json").read_text(encoding="utf-8"))["inputs"]
columns = json.loads(Path("ml/results/inference_schema.json").read_text(encoding="utf-8"))["required_columns"]
identity = f"demo-{uuid4()}"
path = Path("data/processed") / f"stratum-metrology-{identity}.csv"
with path.open("x", encoding="utf-8", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=[*columns, "wafer_id"])
    writer.writeheader()
    writer.writerow({**inputs, "wafer_id": identity})
print(path)
'@ | .\.venv-app\Scripts\python.exe -
```

Single-wafer and batch submissions persist predictions in the signed-in account. Predictions are estimates for engineering review, and input warnings are heuristic. Physical units and individual prediction uncertainty are unverified. The batch display uses the submission response for its ordered prediction table and the owner-scoped job endpoint for job metadata.

## Wafer Explorer

Open `/app/wafers` after signing in. Apply exact equipment, ingestion-job UUID and processing-start bounds, or open a known internal UUID. Filters, page size and offset are in the URL. The API accepts limits from 1 through 200 and reports the filtered total. Processing bounds use source-local ISO timestamps with seconds, an inclusive lower bound and an exclusive upper bound. The backend exposes neither a global source-wafer-ID search nor list-level measurement availability. Open a record to inspect its measurements.

Single Wafer results, Batch CSV row details and Overview recent records link to `/app/wafers/{uuid}`. Section links select `?section=inputs`, `history`, `explanation` or `measurements`. Overview is the default. Browser Back traverses sections. **Back to registry** restores the source registry query when the investigation originated there. A direct link opens the default registry on return.

| Investigation area | Evidence and behavior |
| --- | --- |
| Registry and overview | Owner-scoped `GET /api/v1/wafers` and `GET /api/v1/wafers/{id}`. Manufacturing timestamps retain their original timezone-free representation. Creation and receipt times retain the API offset. Open ingestion job details to request `GET /api/v1/jobs/{id}`. |
| Process inputs | Stored equipment and all stored APC fields, including nulls, with prefix grouping and feature-name search. `GET /api/v1/models/schema` supplies canonical order. The stored snapshot remains readable when schema retrieval fails. Numeric text preserves the parsed value for copying. |
| Prediction history | Displays the complete returned history and stored warning structures, including legacy diagnostics. The backend orders by creation time descending, then UUID descending. Heuristic warnings describe input conditions. |
| Explainability | Opening the section reads `GET /api/v1/wafers/{id}/explanation?top_n=10`. Counts 1–20 are supported. Both targets arrive in one response. Switching targets uses that response. Opening research references separately requests `GET /api/v1/models/current`. |
| Measurements | The detail response supplies observations, provenance and comparisons. Only explicit confirmation sends `POST /api/v1/wafers/{id}/measurement`. Success rereads detail. The frontend offers attachment only when there is no stored observation. |

Explorer property displays use six decimal places for thickness and nine for resistance. Small terms use scientific notation when appropriate. Individual APE uses four decimal places with a scientific fallback for tiny nonzero percentages. Exact values are available in Prediction history, Explainability and the Measurements precision toggle. Timestamp disclosures show the original API strings. The equipment field offers schema suggestions and accepts arbitrary identifiers. Registry warning disclosures show the exact heuristic codes.

The explanation must match the latest persisted prediction and its model version. Each target has its own zero-centered linear axis, signed contributions and remainder. Expand the exact-value table for original inputs, missing flags, direction and absolute magnitudes. The baseline is the fitted model's starting output. Research MAE improvement uses separately evaluated reference predictors. TreeSHAP aggregates transformed-feature attributions to raw inputs and describes fitted behavior without establishing physical causality. Reconstruction error measures numerical agreement with the fitted output. Paired physical error requires a measurement. Predictions and contributions use dataset units with unverified physical units.

Measurement submission accepts either positive finite mean or both together. Historical provenance locks the original filename and stored source wafer ID. Manual provenance requires a traceable reference, with an optional source wafer ID. An optional measurement event time requires seconds and an explicit timezone. Provenance is caller-supplied and has no independent authentication. The API permits **one permanent observation** per wafer. Omitting a target permanently leaves it unobserved under this contract. Individual residuals use measured minus predicted. Research aggregate bias uses the opposite sign. APE describes one paired target, while MAPE summarizes a population.

Registry and detail reads cancel superseded requests. The authenticated client handles expiry and owner-scoped reads. Pending measurement attempts retain the original payload and key in memory for the signed-in session and wafer, including after a detail reread or navigation. **Retry previous submission** explicitly replays that attempt. **Discard retry** starts a fresh review and allocates a new key on confirmation. A reload or new sign-in ends this retry context. Inspect persisted detail before initiating another submission. Model capacity, compatibility and availability failures affect explanation generation independently of stored evidence.

## Live Wafer Explorer verification

1. Start FastAPI and Vite using the local setup above. Open `http://127.0.0.1:5173/app/wafers` and sign in to the account that owns the historical upload. Try a page size of 10, Next, Previous and reset. Filter on ingestion job `b7f3d172-b1f3-46ba-9cd8-f56e5f8d3fab`. Compare the total with the owned historical upload.
2. Open **Open a wafer by internal UUID** and enter `a2d3b4a7-627e-4ebc-b602-df39959f52be`. The read-only verification record is source **V612558718**, source row 17, equipment `equipment_1`. Check the manufacturing and ingestion timestamps. In **Process inputs**, inspect 110 APC fields, including 36 nulls. In **Prediction history**, verify model `1.0.0` and prediction `b2d06761-1d22-423f-bfb5-51dd5777e947` against the saved record.
3. Open **Explainability**, switch targets, change the feature count, and expand the exact values. Check prediction association, baseline, signed terms, remainder and reconstruction. In **Measurements**, compare the following previously verified values in original dataset units. This record already has its permanent observation.

   | Target | Persisted prediction | Physical measurement | Signed residual |
   | --- | ---: | ---: | ---: |
   | Mean thickness | 150.79783630371094 | 150.17160998495598 | −0.6262263187549593 |
   | Mean resistance | 0.0029088386800140142 | 0.0029236149535607 | +0.000014776273546685936 |

4. The historical registry export identifies the **attachment verification record** **V612515011**, UUID `df6613e1-e507-42b3-9dd8-9215b2981f80`, row 6, equipment `equipment_14`, in the same job. The user attached both targets during live verification. Open this record in **Measurements** to inspect the existing attachment and turn on **Show exact measurement and comparison values**.
5. From the repository root, obtain the candidate’s observed values from the original local CSV with the existing read-only extractor. It checks the title, columns and unique exact source ID and validates the resulting request.

   ```powershell
   .\.venv-app\Scripts\python.exe -B -m scripts.extract_measurement --wafer-id V612515011
   ```

6. Compare the extractor output with the existing observation and check the compact and exact views. Review both themes and a narrow viewport. [Live evidence and final acceptance](../docs/testing_report.md#phase-443-final-user-acceptance)

## Checks and production bundle

Run from `frontend/`:

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:browser
```

For an existing Edge install, set `$env:STRATUM_BROWSER_CHANNEL = 'msedge'` in the test terminal and skip the Chromium download. Set `$env:STRATUM_CAPTURE = '1'` to write the review images to `.visual-review-refined/`. The original review is preserved in `.visual-review/`. Browser tests start a production preview on port 4173 and intercept application API requests with **synthetic fixtures**. The tests require no backend or database. The build emits `dist/`. A production static host needs SPA routing to `index.html` for frontend URLs and a same-origin reverse proxy for API and health routes, or an explicitly configured API origin and allowed CORS origin. Serve only `dist/`.

To manage the preview separately, run `npm.cmd run preview -- --port 4173 --strictPort` in another terminal and set `$env:STRATUM_USE_EXISTING_PREVIEW = '1'` for the browser test command.

## Architecture

- `src/app` owns routing, providers and the dark-default theme. Only the theme preference is stored in localStorage. Shared CSS custom properties map to Tailwind v4 utilities.
- `src/lib/api` holds concrete API response types and an origin-scoped fetch client. Requests omit cookies, reject redirects, time out, can be cancelled, and support both JSON and browser-managed multipart boundaries.
- `src/features/auth` handles register, sign-in, profile retrieval and the in-memory session. Registration moves to sign-in using the backend’s ID-only response. Refreshing or reopening clears the session. Logout clears the browser state, while the issued token remains subject to backend expiry. A protected 401 or the reported expiry clears the active session.
- `src/features/workspace` contains grouped navigation, account controls, a responsive inspector column and Overview resources. The Overview reads the owned wafer page and loaded model evidence. Readiness comes from the backend. Recent wafer timestamps are ingestion timestamps formatted in the browser’s locale and timezone.
- `src/features/landing` owns the static research projection and the lazy GSAP ScrollTrigger choreography. Media queries switch to normal document flow at small sizes and when reduced motion is requested. Route unmounts revert the scoped GSAP context and cancel outstanding reads. The hero and material chapters share one scene. CSS transforms position three locally served studio-rendered WebP plates (272 kB combined). A cached decode promise gates the handoff from the immediate vector wafer. Reduced-motion, tablet and mobile layouts show static compositions in document order. Authentication reuses the same assets in a tighter crop. The artwork has no continuous rendering loop or WebGL dependency. To regenerate it with the existing research environment, run `.\.venv\Scripts\python.exe frontend/art/render_material.py` at the repository root. The generator uses NumPy and Pillow only at authoring time.
- `src/components` contains original brand components, Radix-backed primitives, semantic controls, tables and feedback states. Model Analytics uses native HTML and CSS for labeled, responsive charts.

Phases 4.4.1 and 4.4.2 are complete. The user verified both live Virtual Metrology workflows with the genuine development fixture. Both returned thickness `152.1706085205078` and resistance `0.002884051762521267` in dataset units with model `1.0.0`. [Live verification](../docs/testing_report.md#phase-442-user-live-verification) · [Design and provenance](../docs/design/creative_direction.md)
