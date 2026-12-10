# Testing plan and evidence ledger

## Phase 4.5.2A Equipment Analytics backend

**Complete and accepted.** Implementation started on `feature/application-mvp` at `967ea42b4070d0acb9981ed38b6d8b5d7056fa62`, the committed and accepted Phase 4.5.1C. The tracking ref and live GitHub branch matched. The initial tracked tree and index were clean. `Microsoft/` was already untracked. The regression results below are from implementation. Closure retained them and checked repository integrity and Git readiness.

| Command or check | Actual result |
| --- | --- |
| `.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short` | Final run **297 passed, 0 failed, 0 errors, 0 skipped, 2 warnings** in 24.35 seconds with access to the trusted model files and pytest temp directory. Warnings were the existing Starlette httpx and AnyIO deprecations. |
| Initial runs | The targeted run stopped at a new test that used the analytics cache-header assertion on a wafer-detail response. The test now checks the existing detail contract directly. The first full run in the Windows sandbox recorded 226 passes, 22 failures, 49 setup errors and 2 warnings. Model artifact and pytest temp access were denied. The unrestricted rerun passed. |
| `.\.venv-app\Scripts\python.exe -m pip check` | `No broken requirements found.` |
| Alembic heads and guarded current/check | `0003_quality_observations (head)`. The integration suite exercised the existing isolated migration cycle and seeded upgrade. A separate read-only Alembic check on `stratum_test` reported `No new upgrade operations detected.` |
| Trusted bundle | All seven payload hashes matched the local 1.0.0 manifest and the committed serialization evidence. Manifest SHA-256 matched `eece2cb7b35742aed27eb4c83196deda4e9132ac4cd928e97266cedb643e06c6`. |
| Owner walkthrough | All four new PowerShell blocks parsed. The application database was outside automated verification. |
| Retained frontend baseline | 90 Vitest passes, 18 Playwright passes in Edge, zero reported violations over 26 selected axe scans, and passing TypeScript, ESLint and production build. Frontend files were outside this phase and those checks were not rerun. |

The added tests use synthetic records in the guarded `stratum_test` database. They check authentication, cross-owner isolation, absent and null equipment, case-sensitive groups, bounded pages including offsets beyond the inventory, withheld cohorts from older model versions, local date boundaries, ingestion channels, partial evidence, overlapping warnings, quality and stability independence, and consistency with Quality Monitoring, overview and wafer detail. Read-only repeatable-read instrumentation verifies one evidence statement. The arithmetic checks use thickness errors +2 and −1 (MAE 1.5, RMSE √2.5, MAPE 12.5%, bias +0.5) and resistance errors −0.001 and +0.001 (MAE and RMSE 0.001, MAPE 12.5%, bias approximately zero) with different paired wafer populations and different contributing version counts. The extreme-value test checks true zero, subnormal values and MAPE overflow handling. The API tests include both model and database unavailability.

`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` ran the actual bound query on guarded PostgreSQL with 5,208 synthetic wafers per owner, two owners, 80 named groups plus a null group, two predictions per wafer and partial measurements and quality receipts. The fixture transaction rolled back and the isolated database had zero users afterward. An initial plan probe attempted literal rendering of JSONB bind values and was retried with the actual bound SQL.

| Case | Execution time | SQL rows |
| --- | ---: | ---: |
| Default group page | 852.738 ms | 50 |
| Exact equipment filter | 10.824 ms | 1 |
| Limit one after offset 50 | 842.919 ms | 1 |
| Offset beyond the last group | 890.014 ms | 1 totals-only row |

The exact filter used `ix_wafers_owner_equipment`, `uq_predictions_wafer_version` and the unique measurement and quality wafer indexes. The default plan also used the owner/equipment and wafer/version indexes and had a hash join. No plan used temporary blocks. Full-cohort inventory work dominated this isolated fixture even on smaller pages. These timings measure isolated PostgreSQL query execution on synthetic data.

### Phase 4.5.2A live API acceptance

The owner verified readiness with the database and model available. OpenAPI listed GET routes for `/api/v1/analytics/overview`, `/api/v1/analytics/quality` and `/api/v1/analytics/equipment`. Owner authentication succeeded and anonymous equipment access returned HTTP 401. The unfiltered response used the latest persisted prediction association and the original dataset scale.

| Equipment in returned order | Wafers | Unavailable runstart |
| --- | ---: | ---: |
| `equipment_1` | 6 | 0 |
| `equipment_13` | 9 | 4 |
| `equipment_14` | 4 | 0 |
| `equipment_2` | 3 | 0 |
| `equipment_9` | 2 | 0 |

The five groups accounted for all 24 wafers. The live cohort had zero missing-equipment wafers. Null-group behavior was verified with isolated synthetic records.

| Request | Returned equipment | Returned / omitted groups | Returned / omitted wafers | Full cohort |
| --- | --- | ---: | ---: | ---: |
| Default | All five | 5 / 0 | 24 / 0 | 24 |
| `group_limit=1&group_offset=0` | `equipment_1` | 1 / 4 | 6 / 18 | 24 |
| `group_limit=1&group_offset=1` | `equipment_13` | 1 / 4 | 9 / 15 | 24 |
| `group_limit=1&group_offset=5` | Empty page | 0 / 5 | 0 / 24 | 24 |
| Absent equipment identifier | Empty cohort | 0 / 0 | 0 / 0 | 0 |

All pagination reconciliation assertions passed.

| Evidence | `equipment_1` | `equipment_14` |
| --- | ---: | ---: |
| Wafers / selected predictions | 6 / 6 | 4 / 4 |
| Physical records / eligible pairs per target / canonical observations | 1 / 1 / 1 | 1 / 1 / 1 |
| Physical record, quality observation and known stability coverage | 1/6 each | 1/4 each |
| Each of the four quality fields, good / bad / unavailable | 1 / 0 / 5 | 1 / 0 / 3 |
| Stability, stable / unstable / unavailable | 0 / 1 / 5 | 1 / 0 / 3 |
| Upload-channel wafers | 6 | 4 |
| Warning evidence, available / unavailable / flagged / clear | 6 / 0 / 6 / 0 | 4 / 0 / 4 / 0 |
| Elevated missingness / extreme sensor values | 6 / 3 | 4 / 2 |
| Unknown equipment / missing equipment / other warnings | 0 / 0 / 0 | 0 / 0 / 0 |
| Unavailable runstart | 0 | 0 |

`Compare-EquipmentQuality` passed for both named groups and the absent identifier. It reconciled cohorts with Quality Monitoring and overview, matched coverage, recorded quality, stability, paired and warning sections, and checked channel counts, unavailable timestamps, denominators and investigation eligibility. For each available target it matched the highest-error reference to wafer detail, including the same prediction and measurement and the opposite sign of the Wafer Explorer residual.

The two historical details were retrieved without missing-reference or changed-evidence warnings. Both retained their previously verified predictions and physical values. `V612558718` belonged to `equipment_1` and held observation `0b3a2826-ef88-4724-8efe-545eb575cbe7` with four good labels and unstable stability. `V612515011` belonged to `equipment_14` and held observation `d1669add-3835-4720-aa04-d4faf1406f52` with four good labels and stable stability.

Combined filters on `equipment_14` returned four wafers for model version `1.0.0`, one wafer in the documented 24-hour manufacturing interval derived from `V612515011`, and four upload-channel wafers. Manual and replay filters returned empty cohorts. The verification output did not include the interval's exact timestamps.

### Independent equipment arithmetic

The owner inspected the documented SQL/Python audit and executed it twice with exact equipment filters. Each run used the authenticated owner context, the nonprivileged `stratum_app` role, an independent latest-prediction query and a read-only repeatable-read transaction. The audit compared directly with filtered Quality Monitoring. The separate cross-endpoint checks established agreement with Equipment Analytics. All denominators and metric values passed the documented tolerance, including differences in the last decimal places.

| Equipment | Target | Paired / MAPE eligible / excluded | MAE | RMSE | MAPE (%) | Signed bias |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `equipment_1` | `mean_thickness` | 1 / 1 / 0 | 0.6262263187549593 | 0.6262263187549593 | 0.4170071285895476 | 0.6262263187549593 |
| `equipment_1` | `mean_resistance` | 1 / 1 / 0 | 1.4776273546685936e-5 | 1.4776273546685936e-5 | 0.5054110675104382 | −1.4776273546685936e-5 |
| `equipment_14` | `mean_thickness` | 1 / 1 / 0 | 0.19908121453804029 | 0.19908121453804029 | 0.13079857483496027 | −0.19908121453804029 |
| `equipment_14` | `mean_resistance` | 1 / 1 / 0 | 2.03276205771024e-6 | 2.03276205771024e-6 | 0.0704599987876629 | 2.03276205771024e-6 |

Each row describes one selectively attached pair in dataset units. Equipment rankings, production yield and defect rates require evidence beyond these paired errors, known-label shares and heuristic warning frequencies. Live verification was read-only with respect to evidence and schema. Phase 4.5.2B, Equipment Analytics frontend, is next. [Repeatable owner walkthrough](deployment_guide.md#phase-452a-equipment-analytics-owner-verification)

## Phase 4.5.1C Quality Monitoring frontend

**Complete and accepted on December 8, 2026.** This closes Phase 4.5.1, Quality Monitoring, including the previously accepted 4.5.1A and 4.5.1B. Development started on `feature/application-mvp` at `1829777ec8d3b2cf252d2fead572fdf9b2b5537d`, the accepted Phase 4.5.1B commit. The remote-tracking ref and live GitHub branch matched HEAD. The tracked tree and index were initially clean. `Microsoft/` was already untracked.

| Command or check | Actual result |
| --- | --- |
| `npm.cmd run typecheck` | Passed. |
| `npm.cmd run lint` | Passed with zero lint findings. |
| `npm.cmd test` | **90 passed**, including 22 new synthetic tests, across eight files. |
| `npm.cmd run build` | Vite production build passed. The lazy-loaded Quality JavaScript chunk was 24.39 kB, 7.61 kB gzip. |
| `npm.cmd run test:browser` | **18 passed** in 35.4 seconds with Microsoft Edge and the local production preview. Includes four new cases and all 14 previous cases. |
| Selected WCAG 2/2.1 A and AA axe scans | **26 checks, zero reported violations**, including five added checks across the desktop dashboard, mobile dashboard in both themes, mobile review and mobile receipt. |
| PowerShell walkthrough syntax | All three Phase 4.5.1C command blocks parsed without execution. |
| Backend baseline from Phase 4.5.1B | **275 passed, zero failures, zero skips, two dependency deprecation warnings** in 27.10 seconds. This is the retained baseline for the existing `0003_quality_observations` migration and backend. |
| Trusted artifacts and protected files | All seven 1.0.0 SHA-256 hashes matched the local manifest and committed serialization evidence. The protected Git path comparison was clean. |

The browser suite ran from `frontend/` with `STRATUM_BROWSER_CHANNEL=msedge` and `STRATUM_USE_EXISTING_PREVIEW=1`, using the local preview at `127.0.0.1:4173`. New tests intercept API traffic with synthetic fixtures, including the attachment POST and subsequent GET. They exercise authorization, retry and refresh, superseded reads, exact cohort filters and source-clock bounds, empty and partial evidence, percentage formatting, mixed versions, trend and warning semantics, bounded investigation links, immutable receipt review, idempotency and conflicts. Browser checks used 1440, 820 and 390 pixel viewports with keyboard section and trend-table access and dark and light themes. Early runs exposed ambiguous test selectors and a phone-width investigation-table overflow. The selectors were scoped, and constraining the scroll region and rendering the source-clock timestamp inline resolved the overflow.

The application database was untouched during implementation and automated verification. Documentation closure retained the recorded frontend and backend runs. The current branch, remote-tracking ref and live GitHub tip matched the starting HEAD. The index was empty, `git diff --check` passed for tracked changes, and the ten new files passed the same whitespace check against an empty source. The manifest and seven trusted payloads matched the accepted fingerprints.

### Phase 4.5.1C live browser acceptance

On December 8, 2026, the owner verified the authenticated `/app/quality` workspace and Wafer Explorer in the live application. The submitted screenshots established the dashboard navigation and controls, coverage and channel composition, all four quality distributions, stability and its nine-cell cross-tabulation, both targets' operational metrics, resistance exact-value mode, and the expanded model-version disclosure. They also showed the manufacturing-time charts and expanded data table, warning diagnostics, high-error references, model-version and combined date/version filters, manual and upload filters, and an empty cohort with unavailable proportions. The existing receipt and identifiers, the open form for the second wafer, the new immutable receipt and the updated aggregates were also screenshot-confirmed.

The owner separately confirmed light theme and phone-width layout, six wafers for `equipment_1`, daily trend rendering, and an investigation limit of one showing one reference and one omitted pair per target. The owner also confirmed wafer link destinations, URL filter persistence after reload, reset and refresh behavior, persistence of the new receipt UUID after page refresh, and unchanged paired metrics for both targets after the attachment.

| Unfiltered evidence before attachment | Browser acceptance result |
| --- | --- |
| Recorded wafers, selected predictions and channels | 24 wafers and 24 selected predictions. The expanded disclosure showed all 24 selected predictions from version 1.0.0. Manual 3, upload 21, replay 0, other 0. |
| Physical evidence and paired errors | Two physical measurements and two pairs per target. Both targets' displayed metrics matched the previously accepted independent database arithmetic. Resistance exact-value mode displayed the full returned numeric precision. |
| Quality and stability | One canonical receipt. Quality and stability coverage each 1/24. Each of the four quality fields had 1 good, 0 bad and 23 unavailable. Stability had 0 stable, 1 unstable and 23 unavailable. |
| Warnings | 24 flagged, 24 elevated missingness, 11 extreme sensor values. Unknown equipment, missing equipment and other codes each 0. |
| Manufacturing runstart | Four dated wafers in July 2021, 16 in August 2021 and four with unavailable timestamps. |

The existing receipt for `V612558718` matched accepted Phase 4.5.1A evidence. Wafer `a2d3b4a7-627e-4ebc-b602-df39959f52be` displayed observation `0b3a2826-ef88-4724-8efe-545eb575cbe7` and attachment job `cd7bcb01-15a4-425a-830c-1c0e762a0a09`. The immutable receipt showed all four good labels, unstable recorded stability, Infineon AlCu historical provenance, `apc_spc_AlCu_inputs_outputs.csv`, source wafer ID `V612558718`, an unavailable observation timestamp, and the original application receipt timestamp.

The owner confirmed an open slot for `V612515011` (wafer `df6613e1-e507-42b3-9dd8-9215b2981f80`) and independently ran the original-source extractor.

```powershell
.\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id V612515011
```

The extracted thickness, resistance, resistivity and overall labels were all `good`. Stability was `stable`. Provenance was `infineon_alcu`, reference `apc_spc_AlCu_inputs_outputs.csv`, source wafer ID `V612515011` and `measured_at: null`. The owner submitted those values through the frontend. The screenshot showed the form replaced by the immutable receipt, with all extracted fields, an unavailable observation timestamp, observation UUID `d1669add-3835-4720-aa04-d4faf1406f52`, job UUID `5821ed69-bf4e-497f-86f5-3487dc5e53f7`, and displayed application receipt timestamp `2026-12-08 12:05:10 +05:30`. The owner confirmed the same observation UUID after refresh. HTTP creation status, a genuine keyed retry, a separate attachment-job API lookup and a complete before-and-after wafer field comparison were outside the recorded verification for this attachment.

| Unfiltered evidence after attachment | Screenshot-confirmed result |
| --- | --- |
| Cohort, physical measurements, pairs and channels | 24 wafers, 24 selected predictions, two physical measurements, two paired wafers, 24 flagged wafers, three manual and 21 upload. |
| Quality and stability coverage | Two canonical quality receipts and two known stability records. Each coverage was 2/24 (8.3333%). |
| Each of the four quality fields | 2 good, 0 bad and 22 unavailable. Good among known was 2/2 (100%). Known-label coverage was 2/24. |
| Stability | 1 stable, 1 unstable and 22 unavailable. Stable and unstable shares among known were each 1/2 (50%). |
| Quality–stability cross-tabulation | 1 good/stable, 1 good/unstable and 22 unavailable/unavailable. All other cells were zero. The nine cells sum to 24. |

The additional receipt increased evidence coverage. Recorded good shares describe the known labels, and estimating production yield or changes in manufacturing quality requires different evidence. The paired summaries describe selectively attached measurements in original dataset units and remain distinct from frozen research evaluation. [Browser walkthrough](deployment_guide.md#phase-451c-browser-verification) · [Independent arithmetic](#phase-451b-live-acceptance)

## Phase 4.5.1B operational analytics

**Complete and accepted on December 8, 2026.** The automated results below are the implementation baseline. Closure did not rerun the regression suites. Development started on `feature/application-mvp` at `19263b8219cc7849c7b6f7fd250128d78279b224`, the committed and accepted Phase 4.5.1A. HEAD, the remote-tracking ref and the live GitHub branch matched. The initial index and tracked working tree were clean. The pre-existing untracked `Microsoft/` was left untouched.

| Command or check | Actual result |
| --- | --- |
| Dedicated database preflight | `127.0.0.1:5432/stratum_test`, session and current role `stratum_test_app`, database owner `stratum_test_app`, superuser and BYPASSRLS both false, `0003_quality_observations`, zero users. |
| `.\.venv-app\Scripts\python.exe -m pytest backend/tests/test_analytics.py -q -rs -x -p no:cacheprovider --tb=short` | **33 passed, 0 failed, 0 skipped, 2 warnings** in 2.95 seconds. |
| `.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short` | **275 passed, 0 failed, 0 skipped, 2 warnings** in 27.10 seconds. Warnings were the existing Starlette test-client httpx and AnyIO BlockingPortal deprecations. |
| `.\.venv-app\Scripts\python.exe -m pip check` | `No broken requirements found.` |
| Alembic heads, current and check | `0003_quality_observations (head)`. The guarded suite exercised the existing migration round trip. A separate read-only `command.current` and `command.check` against the isolated database reported `No new upgrade operations detected.` |
| Trusted bundle and protected files | Manifest SHA-256 `eece2cb7b35742aed27eb4c83196deda4e9132ac4cd928e97266cedb643e06c6`. All seven payload SHA-256 values matched the committed serialization evidence. Git comparison was clean for the protected research, ML implementation, dependencies and frontend. |
| Frontend baseline | Retained from prior verification. 68 Vitest and 14 Playwright passes, TypeScript passed, zero violations reported across 21 selected axe scans. No frontend rerun in this phase. |

The new tests use synthetic PostgreSQL records. They cover deterministic latest selection and ties, versions, exact filters and bounds, all evidence and denominator identities, independent thickness and resistance pair arithmetic, invalid legacy values, subnormal and overflow cases, quality and stability disagreements, overlapping stored warnings, occupied buckets, missing dates, truncation and owner-safe detail navigation. Full-response owner isolation compares before and after another owner's inserts. A concurrent same-owner insert between analytical reads shows that all counts, versions, trends and references use the original snapshot. Instrumentation verified repeatable-read, read-only and a fixed query count. The tests also cover unauthenticated access, structured errors, database and model unavailability, unsupported methods, and consistency with Wafer Explorer residuals.

The independent synthetic hand cases used thickness errors +2 and −1 and resistance errors −0.001 and +0.001. Thickness produced MAE 1.5, RMSE √2.5, MAPE 12.5% and signed bias +0.5. Resistance produced MAE and RMSE 0.001, MAPE 12.5% and signed bias approximately zero. Each used two pairs. Additional tests verified the paired version population, empty cohorts and two different target populations in trend buckets.

### Synthetic query plan review

`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` ran on the guarded test database with 5,208 synthetic wafers per owner, two owners, two prediction rows per wafer, approximately one third measured and one fifth with recorded quality. The local PostgreSQL run used rolled-back fixture data and returned the test database to zero users.

| Actual analytics SQL | Execution time | Returned rows |
| --- | ---: | ---: |
| Unfiltered summary | 202.428 ms | 1 |
| Equipment-filtered summary | 30.117 ms | 1 |
| Equipment-filtered trend, 24 latest populated days | 16.203 ms | 24 |
| Equipment-filtered thickness investigation, limit 10 | 9.911 ms | 10 |

The equipment-filtered plans used `ix_wafers_owner_equipment`. The prediction lookup used `uq_predictions_wafer_version`. No temporary blocks were read or written in these plans. These timings characterize the isolated fixture and current plans, with no production latency claim. The initial fixture loader failed because its inline JSON was parsed as a SQL bind parameter. It was corrected to use PostgreSQL JSON construction and the successful timings above came from the rerun.

All six PowerShell walkthrough blocks parsed successfully. The walkthrough SQL and independent Python arithmetic matched the analytics summary on the isolated synthetic data for an unfiltered cohort, a combined equipment/version/channel/date filter, and an empty cohort. The rehearsal used the test connection and the already-open fixture transaction. Production read-only transaction behavior was verified separately by the API tests.

### Phase 4.5.1B live acceptance

On December 8, 2026, the owner used PowerShell 7.7.0 to complete the [read-only walkthrough](deployment_guide.md#phase-451b-user-verification). Backend readiness passed with the database and model available. Authenticated GET requests to `/api/v1/analytics/overview` and `/api/v1/analytics/quality` agreed on shared cohort and coverage statistics. These figures describe the workspace at verification time.

| Evidence | Observed unfiltered result |
| --- | --- |
| Wafers and predictions | 24 recorded wafers, 24 selected predictions, zero without predictions. All selected predictions used version 1.0.0. The cohort and paired metrics were single-version. |
| Physical measurement | 2 attachment records and 22 wafers without an attachment. Each target had 2 valid measurements and 2 eligible pairs. Measurement coverage was 2/24. |
| Quality and stability | 1 canonical quality observation, 23 wafers without one, and coverage of 1/24 for quality and independently for stability. Each of the four quality fields had 1 good, 0 bad and 23 unavailable. Good among known was 1/1. Stability had 0 stable, 1 unstable and 23 unavailable. The nine-cell cross-tab had 1 good/unstable and 23 unavailable/unavailable, with the other seven cells at zero. |
| Ingestion channels | 21 upload, 3 manual, 0 replay, 0 other. |
| Persisted warnings | 24 available, 24 flagged, 0 clear. Elevated missingness 24, extreme sensor values 11, unknown equipment 0, missing equipment 0, other codes 0. |

Recorded good shares describe known labels only. The overlap in heuristic warning counts reflects input conditions. Manufacturing defects and production yield require separate evidence. The workspace measurements are sparse and selectively attached. The target scales use dataset units with physical units unverified. Ingestion channel identifies the submission path. Historical authenticity and frozen research evaluation are separate from these workspace summaries.

| Check | Observed result |
| --- | --- |
| Monthly manufacturing trends | July 2021 had 4 wafers and 4 selected predictions, with zero measurements and null measured means and paired metrics. August 2021 had 16 wafers, 16 selected predictions and 2 measured and paired observations per target. The response distinguished means over all available predictions from means over paired predictions. Four wafers had unavailable manufacturing timestamps. No buckets or wafers were omitted. |
| Equipment `equipment_1` | 6 wafers, 6 selected predictions, 1 physical measurement, 1 quality observation, 6 flagged wafers and 6 upload-channel records. Cohort coverage denominators were 6. |
| Version `1.0.0` and investigation limit 0 | All 24 wafers and both pairs per target were retained. The limit returned empty item lists, with 2 eligible and 2 omitted per target. |
| Manufacturing date range | From inclusive `2021-08-08T09:53:01` to exclusive `2021-08-09T09:53:01`, 2 wafers and 1 pair per target were selected, with one daily bucket starting `2021-08-08T00:00:00`. Unavailable timestamps and omitted buckets were zero. Single-pair errors matched V612558718, with MAE equal to RMSE and absolute bias equal to MAE. |
| Absent equipment | Zero wafers and pairs, null paired error metrics and selected-prediction coverage, and no trend buckets. All empty-cohort assertions passed. |

The owner independently retrieved both historical details, V612558718 and V612515011, and confirmed their predictions, measurements and measurement associations matched the previously verified values. V612558718 retained its canonical observation with four good labels and unstable stability. V612515011 had no quality observation. Both target investigation lists showed two eligible references, zero omitted references and descending absolute-error ordering. The owner explicitly compared the highest-error item for each target with its wafer detail. Both comparisons confirmed matching prediction and measurement associations and the opposite sign of the Wafer Explorer residual.

The owner inspected and executed the documented independent SQL/Python audit for the entire unfiltered owner cohort. The procedure asserted the application database target and nonprivileged `stratum_app` role, used a repeatable-read read-only transaction and authenticated owner context, and selected current predictions independently using PostgreSQL `DISTINCT ON`. All denominator and metric comparisons passed the documented tolerances.

| Target | Paired | MAPE eligible | MAPE excluded | MAE | RMSE | MAPE (%) | Signed bias |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Mean thickness | 2 | 2 | 0 | 0.4126537666464998 | 0.4646464958887181 | 0.2739028517122539 | 0.2135725521084595 |
| Mean resistance | 2 | 2 | 0 | 8.404517802198088e-6 | 1.0546809505953848e-5 | 0.2879355331490505 | -6.371755744487848e-6 |

The Phase 4.5.1B API verification was read-only. The later Phase 4.5.1C browser acceptance records the owner's separate attachment and the completion of Phase 4.5.1. [Frontend live acceptance](#phase-451c-live-browser-acceptance)

## Phase 4.5.1A observed quality foundation

**Complete and accepted on December 8, 2026.** On December 7, 2026, HEAD, the remote-tracking ref and the live GitHub branch tip matched `5bcd7d90a73950138e13741ca23fa1c5745ed3c4` on `feature/application-mvp`. This is the committed, accepted Model Analytics implementation. The initial index was empty, tracked files were clean and the pre-existing untracked entry was `Microsoft/`. The prior accepted figures were 194 backend tests, 68 Vitest tests, 14 Playwright tests and zero reported axe violations across 21 selected scans.

| Command or check | Actual result |
| --- | --- |
| `.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs --tb=short` | **242 passed, 0 failed, 0 skipped, 2 warnings** in 25.89 seconds. The 48 new cases include genuine-source integration and synthetic software tests. The warnings came from the Starlette test client's httpx integration and deprecated AnyIO BlockingPortal import. |
| Test database preflight | Local loopback port 5432, database `stratum_test`, database and table owner `stratum_test_app`. Session and current roles matched, with superuser and BYPASSRLS both false. Initial revision `0002_batch_metadata`, zero users. |
| Migration fixture and read-only schema inspection | Guarded downgrade to base and upgrade through both previous revisions. A pre-existing wafer, prediction, measured mean, provenance, job and source identity survived the new upgrade. Zero quality rows appeared during migration. Alembic reported `0003_quality_observations (head)` and `No new upgrade operations detected.` The test schema returned to zero users. Only SELECT and INSERT quality policies persisted. |
| `.\.venv-app\Scripts\python.exe -m pip check` | `No broken requirements found.` |
| `npm.cmd run typecheck` and `npm.cmd test` in `frontend/` | TypeScript exited 0. Vitest passed 68 tests in seven files. The additive response field required no frontend code change. Browser, accessibility, lint and production build figures belong to the earlier accepted phase. |
| Source and model integrity | Original CSV SHA-256 matched the committed research fingerprint. The local version 1.0.0 manifest matched the committed artifact manifest and all seven payloads matched SHA-256. Protected research, tracked data, inference code and prior migration revisions matched HEAD. |

The genuine integration test uploaded an original 20-row subset to the isolated database using historical prediction ingestion. The wafer detail for V612558718 initially contained no quality observation. After attaching that wafer's original physical means, the test disabled the model, attached its extracted quality, and compared every prior detail field against the saved pre-attachment response. A second physical attachment still returned 409. Existing batch tests inspect the inference frame's exact column list. The full suite also exercised single-wafer prediction.

The synthetic cases cover partial and unavailable evidence, canonical labels, contradictory component and overall records, invalid historical event times, duplicate JSON, invalid provenance, identity and namespace mismatch, unauthorized access and cross-owner reads and writes. Database tests exercised foreign keys, label and nonempty constraints, forced RLS, direct update/delete restrictions and the absence of TRUNCATE privilege. Injecting an exception after insertion rolled back both the job and observation. Concurrent requests with matching keys returned 201/200 and competing keys returned 201/409.

Read-only extractor commands for V612558718 and V612515011 returned good for all four quality fields on both wafers. The former returned unstable and the latter stable. Both returned a null observation event time. These extractions were read-only. Codex performed zero application database writes during implementation and closure. The documentation closure retains the implementation test results and earlier browser baseline. The user performed the live migration and the single historical attachment documented below. [Exact live verification commands](deployment_guide.md#phase-451a-user-verification)

### Phase 4.5.1A live acceptance

On December 8, 2026, the user confirmed the live migration and evidence workflow. With the backend stopped, the user created a 42,809-byte PostgreSQL custom-format backup of `stratum` outside the repository using role `postgres` at `127.0.0.1:5432`. The archive contained all six expected table-data entries, including `alembic_version`. Its SHA-256 was `5214CCAF2E3623692B91A24C9827BDCF5139F66448EE030DC774CC0A1EF8A4E2`. A complete read through `pg_restore --file=NUL` passed. A full restore into a recovery database remains untested.

The application connection assertion passed for `stratum_app`. Alembic upgraded `0002_batch_metadata` to `0003_quality_observations (head)`. FastAPI started, Swagger and OpenAPI were accessible, and `GET /health/ready` returned HTTP 200 with `{"status":"ready","database":true,"model":true}`.

| Live evidence | Verified result |
| --- | --- |
| Historical wafer | `V612558718`, internal UUID `a2d3b4a7-627e-4ebc-b602-df39959f52be`, canonical key `source:["infineon-alcu","V612558718"]` |
| Before attachment | One prediction, one physical measurement and `quality_observation: null` |
| Original dataset extraction | The user ran `scripts.extract_quality`. Thickness, resistance, resistivity and overall labels were all `good`. Stability was `unstable`. |
| Provenance | `source_type: infineon_alcu`, `source_reference: apc_spc_AlCu_inputs_outputs.csv`, `source_wafer_id: V612558718` and `measured_at: null` |
| First POST to `/api/v1/wafers/{id}/quality-observation` | HTTP 201, observation `0b3a2826-ef88-4724-8efe-545eb575cbe7`, job `cd7bcb01-15a4-425a-830c-1c0e762a0a09` and receipt time `2026-12-08T00:26:04.202475+05:30` |
| Receipt and wafer detail | All extracted fields and provenance matched the receipt. The stored observation matched the receipt. Every other detail field matched the original response, including inputs, manufacturing metadata, prediction history, physical measurement and measurement comparisons. |
| Idempotent retry | Key `phase-451a-V612558718-v1` returned HTTP 200 with response content exactly matching the original receipt. |

The initial job lookup returned `Invalid or expired token`. The user reauthenticated and retrieved the existing job without repeating the attachment. The job retained UUID `cd7bcb01-15a4-425a-830c-1c0e762a0a09`, source type `quality`, status `succeeded`, record count 1, succeeded count 1, failed count 0 and null error summary. The new authenticated session returned the same wafer observation and job UUIDs, all labels and stability, original provenance and receipt timestamp, one prediction and one physical measurement. Cross-session persistence passed.

The live acceptance created one quality observation, for `V612558718`. `V612515011` was used for read-only extraction during implementation. [User verification commands](deployment_guide.md#phase-451a-user-verification)

## Phase 4.4.4 Model Analytics

On December 7, 2026, local HEAD, the remote-tracking branch and GitHub's branch tip matched `e7ec85d59cd004256648797e72c45c8d284885fd` on `feature/application-mvp`. This commit contains the accepted Wafer Explorer. The initial index was empty and the only pre-existing untracked entry was `Microsoft/`. Previous baselines were 55 Vitest tests, 12 Edge tests and zero reported violations in 15 selected axe scans.

| Check | Final result |
| --- | --- |
| `npm.cmd run typecheck` and `npm.cmd run lint` in `frontend/` | Both exited 0. |
| `node scripts/model-evidence.mjs --check` | The versioned aggregate projection matched regeneration from the research sources. The projection is 26,258 bytes. |
| `npm.cmd test` | **68 passed** across seven files in 13.91 seconds. Includes 13 focused analytics tests. |
| `npm.cmd run build` | Production bundle built successfully. The lazy analytics JavaScript chunk was 12.49 kB gzipped. |
| `npm.cmd run test:browser` | **14 passed** in 32.7 seconds using Edge against the production preview. |
| `npm.cmd run test:browser -- analytics.spec.ts` | Both new scenarios also passed in 8.5 seconds using the default synthetic model fixture. |
| Selected axe WCAG A/AA scans | **Zero reported violations in 21 scans**, including six in Model Analytics. |
| Backend and database | Previous **194 passed** baseline. The backend suite was not rerun. Backend, schema revision `0002_batch_metadata` and dependencies have no changes. The phase performed zero application database writes. |
| Protected files and bundle | Git comparison to HEAD showed no changes in research, backend or tracked data files. The local manifest matched the committed version and filenames. SHA-256 matched every one of its seven payloads, including both joblib files. |

A read-only in-process check used the existing backend interpreter and `ModelRuntime.load()`, then called the actual `current_model` handler against the verified engine. Its serialized response identified version 1.0.0, 1,042 reserved chronological observations, 4,165 development attribution observations and 20 aggregate interval rows with 2,000 bootstrap repetitions. The response used for review is stored only in the ignored visual-review directory. Browser tests intercepted authentication and transport. The successful analytics scenarios used this recorded handler response, and the outage scenario used a synthetic 503. This exercises the genuine response contract without signing into the user's live service.

The component and browser tests exercise authorization, deep links, target changes, exact and signed numbers, baseline identity, aggregate and paired intervals, attribution magnitude, absent and small subgroups, version mismatch, missing evidence, loading, retry, keyboard input and narrow layouts. Development candidate tables and final-test comparisons have distinct partition labels.

Initial checks caught a missing Node URL import, an inconsistent empty-target fixture and inaccessible target-link names. An Edge test also exposed implicit select labeling. The final implementation uses explicit select labels and visible link content. Two existing lazy-route test waits timed out during a concurrent browser run. A separate complete Vitest run passed. Visual inspection led to a narrow-table scroll cue and preserved numerical cells for values such as 837 and 0.025.

### Model Analytics local captures

The 15 PNGs in `frontend/.visual-review/model-analytics/` use **synthetic browser sessions**. Successful model fields use the recorded genuine handler response. Historical sections use committed aggregate research. Loading and outage conditions are simulated. Captures cover 1440-, 820- and 390-pixel widths in dark and light themes.

- [Overview](../frontend/.visual-review/model-analytics/synthetic-session-overview.png), [thickness performance](../frontend/.visual-review/model-analytics/synthetic-session-thickness-performance.png) and [resistance performance with supplementary baselines and bootstrap intervals](../frontend/.visual-review/model-analytics/synthetic-session-resistance-performance.png).
- [Thickness TreeSHAP](../frontend/.visual-review/model-analytics/synthetic-session-thickness-shap.png), [resistance TreeSHAP](../frontend/.visual-review/model-analytics/synthetic-session-resistance-shap.png), [tablet light](../frontend/.visual-review/model-analytics/synthetic-session-tablet-light.png) and [mobile light](../frontend/.visual-review/model-analytics/synthetic-session-mobile-shap-light.png).
- [Configuration](../frontend/.visual-review/model-analytics/synthetic-session-configuration-light.png), [mobile configuration](../frontend/.visual-review/model-analytics/synthetic-session-mobile-configuration.png), [experiment history](../frontend/.visual-review/model-analytics/synthetic-session-experiments.png) and [chronological methodology](../frontend/.visual-review/model-analytics/synthetic-session-chronology.png).
- [Error diagnostics](../frontend/.visual-review/model-analytics/synthetic-session-errors.png), [mobile dark](../frontend/.visual-review/model-analytics/synthetic-session-mobile-errors-dark.png), [loading](../frontend/.visual-review/model-analytics/synthetic-session-loading.png) and [unavailable](../frontend/.visual-review/model-analytics/synthetic-session-unavailable.png).

### Genuine Model Analytics verification

The user completed an authenticated live walkthrough and supplied 12 genuine application screenshots. The user approved the demonstrated scientific values and overall desktop presentation. The overview showed loaded bundle **1.0.0**, candidates **XGB-4** and **RES-XGB-2**, **1,042** reserved chronological test observations and predictions in original dataset units.

| Demonstrated live view | Mean thickness | Mean resistance |
| --- | --- | --- |
| Final-test performance | MAE, RMSE, MAPE, R² and signed aggregate bias matched the recorded values at displayed precision | MAE, RMSE, MAPE, R² and signed aggregate bias matched the recorded values at displayed precision |
| MAE reduction against prespecified reference | 39.1173% against Equipment Mean | 39.5840% against Global Mean |
| Paired 95% lot-bootstrap interval | 35.9484%–42.1791% | 35.8240%–43.1498% |
| First-ranked global TreeSHAP input and normalized share | T_DEP1_PROCESS, 13.0325% | T_DEP1_PROCESS, 12.4766% |
| Raw inputs / transformed features / boosting rounds | 110 / 157 / 820 | 111 / 173 / 837 |

Both interval views displayed 2,000 paired resamples of 590 lots. Both Global TreeSHAP views used 4,165 development observations. Chronological allocation showed 3,331 training, 834 validation, one purged observation and 1,042 reserved test observations. The final development count was 4,165. The screenshots also showed the resistance absolute-error quantile visualization and the resistance development-stage experimental comparison.

The screenshot verification record covers the demonstrated views. Individual disclosures, the exact-value toggle, subgroup rows, cross-target comparisons and responsive views are outside that record. [Walkthrough and expected values](../frontend/README.md#live-model-analytics-verification) · [Evidence inventory](model_analytics.md)

The documentation audit rechecked the aggregate projection, the bundle manifest and all seven payload hashes against the committed sources. Whitespace checks passed for the 21 proposed staging files. The index stayed empty. The automated results above are the implementation baseline and the regression suites were not rerun for this documentation pass.

### Phase 4.4.4 final user acceptance

The user confirmed final visual and functional acceptance of Phase 4.4.4. This is general acceptance of the workspace. The individually demonstrated observations are recorded in the live walkthrough above. Phase 4.4.4 is complete. The next phase began with the observed quality foundation. The documentation closure retains the recorded implementation verification results. [Phase 4.5.1A live acceptance](#phase-451a-live-acceptance)

## Phase 4.4.3 Wafer Explorer

On December 6, 2026, local HEAD, the remote-tracking branch and the remote branch on GitHub matched `eb0d8241424dea1541cdb526f72a7de2ea16108d`. The only pre-existing untracked entry was `Microsoft/`. The Phase 4.4.2 baseline included 25 passing Vitest tests, eight browser tests before the picker refinement, and a focused passing browser rerun afterward.

| Initial Phase 4.4.3 check | Result |
| --- | --- |
| `npm.cmd run typecheck` | Passed with strict TypeScript. |
| `npm.cmd run lint` | Passed. |
| `npm.cmd test` | **52 passed** in five files, 15.75 seconds. All Explorer observations and writes in tests used synthetic responses. |
| `npm.cmd run build` | Passed using the existing dependencies with Node 24.14.0 and npm 11.9.0. |
| `npm.cmd run test:browser` | **12 passed** in 24.7 seconds on Edge against the production preview. Every application API and health request was intercepted. |
| Selected axe scans | **Zero violations reported** in six Explorer scans and eight existing scans using WCAG 2/2.1 A and AA tags. Explorer scans covered registry, both SHAP targets across two themes, physical comparison, attachment and confirmation. |
| Integrity | The local 1.0.0 manifest file set and each of seven payload SHA-256 digests matched the serialization manifest in Git HEAD. Protected research paths, backend, migration revision and dependency files had no changes. |
| Backend baseline | **194 passed** in the previous backend closure run. This frontend phase did not rerun the backend suite or write to the application database. |

The tests exercise owner-authenticated requests, URL filters and pagination, fractional timestamp bounds, stale reads, deep links, session expiry, read-only APC inputs, schema outages, multiple predictions and legacy diagnostics. Explanation cases exercise both signed scales, exact values, null inputs, remainder and reconstruction fields, version mismatch, capacity, unavailable model, invalid requests and failed integrity checks. Measurement cases exercise complete and partial forms, identity and provenance restrictions, duplicate clicks, conflicts, immutable confirmation, keyed retry after an uncertain response and a detail reread, explicit discard, fresh keys and refreshed comparisons. Missing pairs and an unavailable APE remain distinguishable from zero. Existing browser tests also verified both file pickers and saved-wafer links.

An intermediate lint run caught an obsolete import after sharing schema retrieval. A later typecheck and build caught a missing optional type in the restored measurement review state. Both were corrected. The first browser run passed all scenarios but its Windows preview remained running during teardown. The final browser run used the documented separately managed preview and asserted the exact baseline, fitted output and all four reconstruction diagnostics. A concurrent Vitest run reported 51 passes and one failed wait for the lazy-loaded Virtual Metrology editor. Its test now waits up to three seconds for that specific heading. A separate complete Vitest rerun passed all 52 tests.

### Visual review and live gate

Inspected 17 **synthetic browser fixture** screenshots in the ignored `frontend/.visual-review-refined/explorer/` directory. The review covered the populated and filtered registry, pagination, metadata, inputs, history, both attributions, observation comparison and confirmation, loading, empty and error states, dark and light themes, and 390-, 820- and 1440-pixel layouts. The initial phone layout pushed the registry below its filters. The revised phone layout opens with collapsed filters and visible records. Wide tables support horizontal scrolling with a visible cue. To regenerate Explorer captures against a fresh production build, set `$env:STRATUM_EXPLORER_CAPTURE = '1'` and `$env:STRATUM_BROWSER_CHANNEL = 'msedge'` before running the browser suite.

### Targeted presentation refinements

TypeScript, ESLint and the production build passed. The complete Vitest suite passed **55 tests** across six files in 19.25 seconds. The complete Edge Playwright suite passed **12 tests** in 29.3 seconds against the production preview. The suites used synthetic API responses and verified accessible exact values, target precision, signed and tiny nonzero values, percentage formatting, original timestamps, editable equipment suggestions, and keyboard warning disclosures. Seven Explorer axe scans and eight existing scans reported zero violations. The comparison region had no horizontal overflow at 1280 and 1440 CSS pixels with rounded values. At 390 pixels, wide tables scroll within the page. I inspected dark and light desktop and mobile captures in the ignored `frontend/.visual-review-refined/explorer-16b/` directory.

During refinement, test selectors were updated for the schema request and the additional precision disclosures. Browser and axe checks surfaced a timestamp label mismatch and mobile overflow from the screen-reader label inside the registry table. The final checks passed after the label and its positioning were corrected. Protected research, backend contracts, migration and dependency files had no changes. The bundle manifest file set and all seven SHA-256 payload checks matched Git HEAD. Codex performed no application database writes.

### Genuine live verification reported by the user

The user approved the overall desktop direction and verified a populated registry with combined equipment and historical ingestion-job filters. For V612558718, the user inspected metadata, searched the stored inputs, reviewed persisted prediction history, switched both Local TreeSHAP targets, changed the feature count between 10 and 1, and compared the existing physical measurement. Resistance reconstruction diagnostics matched previously verified exports. A separate offline check of the saved genuine detail verified the reported manufacturing metadata, APC counts, stored feature value and latest prediction identity.

| V612558718 evidence | Live observation |
| --- | --- |
| Internal UUID and source row | `a2d3b4a7-627e-4ebc-b602-df39959f52be`, row 17 |
| Manufacturing metadata | `equipment_1`, `machine_4`, lot `V7180107`, batch `13587633` |
| APC snapshot | 74 available, 36 missing, `T_DEP1_PROCESS` = 16.256697185173113 |
| Prediction | Model `1.0.0`, ID `b2d06761-1d22-423f-bfb5-51dd5777e947` |

The user supplied screenshots of the immutable confirmation and successful comparison for historical wafer **V612515011**, UUID `df6613e1-e507-42b3-9dd8-9215b2981f80`. The confirmation showed `infineon_alcu`, reference `apc_spc_AlCu_inputs_outputs.csv`, exact source ID `V612515011`, and unavailable measurement event time. The stored comparison associated model `1.0.0`, prediction `2c74bf0a-8f84-4c03-8014-65afb3ccccf6`, measurement `c7fc7320-977e-4a0a-8029-ae5684dffba6` and measurement job `19a514f8-1d60-4ab1-9f44-cedb9a5daf60`.

| Target | Predicted | Measured | Signed residual | Individual APE |
| --- | ---: | ---: | ---: | ---: |
| Thickness | 152.00534057617188 | 152.20442179070992 | +0.19908121453804029 | ≈ 0.130798574835% |
| Resistance | 0.00288702012039721 | 0.0028849873583395 | −0.00000203276205771024 | ≈ 0.070459998788% |

The existing read-only extractor independently matched both measured means to the unique V612515011 row in the original local CSV. Recomputing the supplied pairs with binary64 arithmetic reproduced both signed residuals and APE values of `0.13079857483496027%` and `0.07045999878766292%`. This check used local evidence and performed zero application database writes.

The detailed user report covers the workflows listed above. Reload persistence, exhaustive pagination, restoration of the registry query on return, `top_n=20`, and individual mobile and light-theme observations were outside that detailed report. [Read-only walkthrough](../frontend/README.md#live-wafer-explorer-verification)

### Phase 4.4.3 final user acceptance

On December 7, 2026, the user reported completing the final live and visual verification and responded **“Verified, proceed.”** The checklist covered registry presentation and equipment suggestions, readable warning labels, target-aware Local TreeSHAP formatting, access to exact values, measurement comparison and persistence, and theme and responsive presentation. This was a general acceptance of the checklist. The detailed genuine evidence above and the automated synthetic results remain the records for individual checks.

Phase 4.4.3 is complete. Documentation closure reused the final refinement baseline of **55 Vitest tests**, **12 Edge Playwright tests** and **zero reported axe violations across 15 scans**, with passing TypeScript, ESLint and production build checks. The previous 194-pass backend baseline remains on record. The regression suites were not rerun during documentation closure. Phase 4.4.4, Model Analytics frontend, is next.

## Phase 4.4.2 Virtual Metrology frontend

On December 1, 2026, `npm.cmd run typecheck`, `npm.cmd run lint` and `npm.cmd run build` passed. `npm.cmd test` reported **24 passing tests** in four files. The complete `npm.cmd run test:browser` suite reported **eight passing tests** on Edge against the production preview. Browser API traffic used synthetic responses with the committed 110-sensor schema. The new smoke test covered the protected route, JSON import, an exact prediction payload, template bytes, multipart CSV submission, row and column diagnostics, ordered results, job lookup and both layouts at 390 CSS pixels. Selected axe scans of both modes reported zero violations. Vitest covered invalid inputs, duplicate submission protection, heuristic warnings and original-key retry.

The genuine local development fixture round-tripped all 111 input values through the frontend importer and payload preparation. A separate Git-ignored demonstration CSV generated from that fixture passed the backend CSV parser as one prediction-format row. Both checks ran without database access.

Inspected desktop and mobile browser captures of both modes with synthetic responses. Desktop placed single-wafer results beside the editor. Mobile stacked the panels, with a link to saved results. Batch results scrolled within the table. Captures are in `frontend/.visual-review-refined/`.

The 194-test backend baseline was retained. This phase changed no backend functionality or configuration. Codex performed no application database writes. [Live walkthrough](../frontend/README.md#live-virtual-metrology-demonstration)

## Phase 4.4.2 user live verification

The user completed single-wafer prediction and batch CSV prediction on the live demonstration account using the genuine development observation from the model 1.0.0 inference fixture. Both runs returned equipment `equipment_13`, mean thickness `152.1706085205078`, and mean resistance `0.002884051762521267` in dataset units. Both values matched the fixture outputs exactly.

| User observation | Single wafer | Batch CSV |
| --- | --- | --- |
| Input | 74 populated and 36 missing APC inputs | `stratum-metrology-demo.csv`, 3,705 bytes, prediction format |
| Saved records | One prediction | 1 total, 1 succeeded, 0 failed |
| Job ID | `d3cdf2dd-164c-46b8-bbfa-17a38b941a59` | `3507318d-41da-4310-a529-737949650ee2` |
| Wafer ID | `e4553d68-5a78-42fa-97ef-5475036f0444` | |
| Prediction ID | `bc195254-de50-4ff2-963c-8c18f31401a7` | |
| Warning evidence | `ELEVATED_MISSINGNESS`, `EXTREME_SENSOR_VALUES` | Two warning codes displayed |

The user also retrieved the persisted batch job details. These observations came from the user’s live session, separately from the browser fixture tests.

### File picker closure checks

TypeScript, ESLint and the production build passed. Vitest reported **25 passed** across four files. Initial Vitest runs hit the five-second timeout in a test that typed several fields character by character. The final run set fixture field values directly while retaining the browser keyboard test. The focused Edge Playwright smoke passed, including keyboard activation of the JSON chooser, long filename display, both themes, the CSV flow and mobile width checks. Selected axe scans reported zero violations. Dark and light captures were visually reviewed in `frontend/.visual-review-refined/`. The tests covered same-file reselection, replacement, invalid JSON and schema inputs, and removal with retained editor values and prediction snapshot.

Read-only verification matched the trusted manifest digest and all seven bundle artifact hashes. The working tree check found no backend, migration, dependency or protected research changes. Phase 4.4.2 is complete.

## Phase 4.4.1 user acceptance

The user explicitly reported the following at phase closure, separately from the automated browser fixture results.

- Approved the refined cinematic landing page after visual review.
- Accepted the established creative direction.
- Confirmed successful live authentication.
- Confirmed verification of genuine backend-connected workspace data.

The expected demonstration baseline is 21 wafers, model version `1.0.0`, and 1,042 reserved chronological test observations. The expected MAPE is approximately 0.786179% for thickness and 0.836203% for resistance. These are reference values. The user reported workspace verification at the workflow level and supplied no individual field readings for this acceptance record.

Phase 4.4.1 is complete. Phase 4.4.2 Virtual Metrology frontend is next.

## Phase 4.4.1 cinematic refinement

The December 1, 2026 refinement reused the existing dependency pins and production preview on Edge. Browser authentication checks intercepted API requests with synthetic fixtures. The landing comparison and attributions use the verified development observation V612558718.

| Production and regression checks | Result |
| --- | --- |
| `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build` | Passed. Vite emitted 1,839 transformed modules. |
| `npm.cmd test` | 21 passed across three files in 14.54 seconds. |
| `npm.cmd run test:browser` | Seven passed in 23.9 seconds. Checks include decode failure, scroll reversal, both visible pipeline endpoints, target selection, research precision, navigation cleanup and protected routes. |
| Scoped axe checks | Zero violations on the dark landing and sign-in, light reduced-motion landing, and dark and light fixture workspaces. |
| Browser errors | The fixture suite observed no unexpected asset errors, uncaught page errors or unexpected console errors. |
| Integrity | Read-only SHA-256 comparison matched seven files against the local 1.0.0 manifest and committed serialization record. The backend, research sources, split manifest and dependency pins were unchanged. No application database writes. |

The original screenshots remain in `frontend/.visual-review/`. The final desktop, tablet and mobile captures, side-by-side comparison, sampled scroll walkthrough and timing records are in `frontend/.visual-review-refined/`. Both folders are Git-ignored. The screenshots show early, intermediate and separated plates, pipeline entry and exit, both attribution targets, workspace reveal, authentication, light theme and reduced motion. Document widths matched the 320, 390, 820, 960 and 1440 CSS pixel viewports in the responsive probe. The first three used normal flow.

Early browser captures exposed an unreliable SVG image-load handoff. Explicit image decoding now gates the change from the vector artwork, with a fallback for missing decode support and rejected decodes. Review of the first rendered version led to wider plate separation, an earlier leftward transition to clear incoming text, and stronger diagram contrast and output labels. The screenshot walkthrough samples scroll positions at fixed steps and has its own playback timing.

The three original WebP plates occupy 272,248 bytes combined. Vite reported 119.72 kB gzip for the entry, 4.34 kB for the landing chunk, 1.93 kB for the shared material component, 45.34 kB for choreography and 9.80 kB for CSS. The pre-refinement entry, landing, choreography and CSS figures were 119.74, 3.29, 45.15 and 8.67 kB respectively.

A 3.9-second scroll probe on headless Edge at 1440 × 900 recorded 182 animation-frame intervals with a 16.7 ms median, 17.0 ms p95 and 416.7 ms maximum on a fresh visit. After the images and fonts settled, the first traversal recorded a 166.7 ms maximum and the repeated traversal recorded a 17.1 ms maximum across 234 intervals. Artwork uses individually transformed HTML images; the earlier SVG-image prototype had a 200 ms maximum on its first settled traversal. These local timing samples include browser startup and rendering variability. Initial hitches remain visible in the timing record. Hardware-device, cross-browser and matched pre-refinement performance comparisons remain unmeasured.

The existing backend regression baseline is 194 passing tests. Backend code and configuration remained unchanged, so the suite was not rerun for Phase 4.4.1.

## Phase 4.4.1 frontend verification

On December 1, 2026, the frontend checks ran on Windows with Node.js 24.14.0,
npm 11.9.0 and the frontend package manifest and lockfile.

| Check | Observed result |
|---|---|
| `npm.cmd run typecheck` and `npm.cmd run lint` | Both exited successfully. |
| `npm.cmd test` | 21 Vitest tests passed across three files in 13.01 seconds. |
| `npm.cmd run build` | Vite 8.4.0 produced the production SPA. The bundling step reported 742 ms. The GSAP chunk was 45.15 kB gzip. |
| `npm.cmd run test:browser` | Six Playwright tests passed in 18.2 seconds on Microsoft Edge against a local production preview. |

Synthetic API fixtures covered valid and invalid login, ID-only registration,
duplicate registration, rate limits, protected redirects, expiration, logout,
owner-paginated wafer and model payloads, degraded readiness and empty or
unavailable data states. A separate test compared the public research projection
against committed evidence. Browser checks covered reversible wafer motion,
pinned pipeline and path progression, perspective reveal, resize and
reduced-motion cleanup, dark and light themes, sidebar collapse, keyboard
dismissal of mobile navigation and refresh behavior. The selected axe scans
reported zero violations. Browser tests reported no uncaught page errors or
unexpected console or asset errors.

The browser review captured 15 screenshots in the Git-ignored
`frontend/.visual-review/` folder at desktop (1440 × 900), tablet (820 × 1024)
and mobile (390 × 844) sizes. Reviewed views include all landing chapters,
sign-in, registration, both workspace themes, and mobile navigation. Workspace
screenshots use synthetic API fixtures. Review refinements addressed the type
reveal, authentication illustration contrast, neutral missing-value labels,
and the mobile table overflow instruction. Early desktop test runs found a
transform assertion sensitive to SVG serialization and a path animation that
rounded intermediate values. The final suite checks geometric reversal and
fractional SVG path progression. The Windows execution session retained the
auto-started preview process on early runs. The final browser run reused a
separately managed preview.

Browser tests intercepted API traffic. The agent did not access the application
database or sign in to the demonstration account. No backend code or
configuration changed, so the 194-test backend regression baseline was not
rerun. Read-only SHA-256 verification matched all seven local trusted bundle
files to the 1.0.0 manifest and committed serialization evidence. Git showed
no edits to the protected research files or staged changes.

The separate user acceptance record closes the phase. [User acceptance](#phase-441-user-acceptance) · [Frontend setup](../frontend/README.md)

## Phase 4.3.5 automated verification

The complete regression run reported **194 passed in 21.36 seconds**, with
zero failures or skips and the two existing TestClient deprecation warnings.
The suite includes 53 new measurement cases and all 22 original ML inference
tests. Test accounts, synthetic observations and injected faults were kept
separate from the genuine AlCu source observations.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
.\.venv-app\Scripts\python.exe -m pip check
.\.venv-app\Scripts\python.exe -m alembic -c backend/alembic.ini heads
.\.venv-app\Scripts\python.exe -m scripts.extract_measurement --wafer-id V612558718
```

| Check | Observed outcome |
|---|---|
| Request validation and access | Tests exercised strict positive finite means, both partial forms, null and missing values, disallowed JSON types and extra or duplicate fields, provenance shape and timestamp bounds, historical identity mismatch, invalid UUIDs and bearer authentication. Foreign and unknown wafers gave the same 404. Forced RLS and both measurement composite foreign keys protected cross-owner records and associations. |
| Atomicity and retries | Matched keys returned identical results. Changed content, changed wafer and cross-operation key reuse conflicted. Concurrent POSTs synchronized at the database insert and left one observation for both matching and different keys. A failed insert after claiming a job rolled back both records, and a retry with the same key succeeded. A partial observation blocked later extension. |
| Comparison integrity | Tests exercised positive, negative and zero residuals, both absolute errors, percentage error, overflow to a null percentage, and legacy invalid measured means. Reads handled missing targets and missing predictions. Tests checked both latest-prediction ordering keys, exact prediction identity and version, a later prediction, and legacy response fields. Attachment and detail worked during a simulated model outage using persisted inputs and predictions. |
| Genuine source | Exact CSV extraction found `V612558718` with measured means `150.17160998495598` and `0.0029236149535607`, in dataset units. The test uploaded genuine historical source rows to `stratum_test`, resolved the persisted source identity, attached both observations from that row as one record, and independently checked both target comparisons against the persisted `1.0.0` prediction. No measurement event time was supplied. |
| Database and dependencies | All PostgreSQL integration tests verified `stratum_test` and the non-privileged `stratum_test_app` identity. The shared fixture passed the guarded migration round trip and upgrade with persisted data. The targeted rerun of `backend/tests/test_postgres.py::test_migration_roundtrip` reported `No new upgrade operations detected.` Head was `0002_batch_metadata`. `pip check` reported `No broken requirements found.` Phase 4.3.5 requires no migration or new dependencies. |
| Protected evidence | All seven artifact SHA-256 hashes matched the baseline serialization evidence. The manifest hash matched its pre-change hash. Git showed no changes to the ML implementation, original inference tests, research notebooks, split manifest or dependency pins. |

The first focused run encountered sandbox access errors for the trusted
bundle and pytest's temporary directory. The first full run with access
reported 193 passes and one test failure. The new genuine test now resolves
the source wafer through persisted wafer metadata because the batch response
contains only internal wafer IDs. The complete rerun passed.

The December 1, 2026 closure run of the same regression command reported
**194 passed in 26.71 seconds**, with zero failures or skips and the same two
TestClient deprecation warnings. It included all 22 original inference tests.
The PostgreSQL fixture verified `stratum_test` as `stratum_test_app` and ran
Alembic schema comparison. `pip check` again reported no broken requirements.
The targeted review confirmed owner filtering, atomic job and measurement
persistence, duplicate handling under concurrency, prediction and APC snapshot
preservation, null and arithmetic behavior, and model outage independence.
The shared duplicate-JSON validator preserves single-prediction behavior.
The trusted manifest and all seven artifact hashes matched their baselines.

## Phase 4.3.5 live verification

On December 1, 2026, the user confirmed database and model readiness and ran
the [PowerShell walkthrough](api_contracts.md#live-verification-in-powershell-7)
with the existing demonstration account. The source identity matched and the
genuine historical attachment returned HTTP 201. The identical keyed retry
returned HTTP 200 with identical response content. The zero-thickness request
returned HTTP 422 `validation_error`. The original prediction history and
canonical APC inputs matched their pre-attachment responses. Detail returned
one measurement and one comparison with matching record identities, and all
comparison assertions passed.

| Evidence | Value |
|---|---|
| Source wafer | `V612558718` |
| Persisted wafer | `a2d3b4a7-627e-4ebc-b602-df39959f52be` |
| Prediction | `b2d06761-1d22-423f-bfb5-51dd5777e947`, model `1.0.0` |
| Measurement | `281f5d06-53a7-4971-94b4-2243f178592a` |
| Measurement job | `65cdeebb-6a7d-4bb6-855c-f86d54d40843` |
| Idempotency key | `phase-435-V612558718-v1` |
| Provenance | `infineon_alcu`, `apc_spc_AlCu_inputs_outputs.csv`, source wafer `V612558718`, `measured_at: null` |
| Receipt time | `2026-12-01T02:05:25.330787+05:30` |
| Comparison policy | `latest_persisted_prediction` |

| Target | Predicted | Measured | Signed residual | Absolute error | APE |
|---|---:|---:|---:|---:|---:|
| Mean thickness | 150.79783630371094 | 150.17160998495598 | -0.6262263187549593 | 0.6262263187549593 | 0.4170071285895476% |
| Mean resistance | 0.0029088386800140142 | 0.0029236149535607 | 0.000014776273546685936 | 0.000014776273546685936 | 0.5054110675104382% |

Means and errors use `dataset_units`, with APE expressed as a percentage.
Live residuals use measured minus predicted. Frozen research bias uses
predicted minus measured. Both errors are below 1% for this single historical
development observation. The comparison illustrates the API workflow. Held-out
performance is evaluated on the reserved research test partition. Physical units
remain unverified, and percentage errors provide neither an engineering
acceptance classification nor a confidence score.

Independent local verification read `data/processed/phase-435-measurement-V612558718.json`
and `data/processed/phase-435-wafer-detail-V612558718.json` and matched the two
measured means against the unique exact `wafer_id` row in the original AlCu CSV.
It confirmed all identifiers, provenance, receipt time, 111 canonical input
fields including 36 missing APC inputs, and all ten numeric comparison fields.
`thickness_quality`, `resistance_quality`, `stable_state`, `thickness_points`,
`resistance_points`, and `resistivity_points` were null. Both exports are Git-ignored.

The user also ran read-only PostgreSQL queries using the demonstration account's
transaction-local owner context. After the creation, retry and invalid request,
the observed changes were one measurement job and one measurement.

| Table | Before | After |
|---|---:|---:|
| `ingestion_jobs` | 2 | 3 |
| `wafers` | 21 | 21 |
| `predictions` | 21 | 21 |
| `measurements` | 0 | 1 |

## Phase 4.3.4 automated verification

The full regression suite reported **141 passed, zero failures or skips, and
two existing TestClient deprecation warnings in 20.74 seconds**. This includes
30 new explanation cases and all 22 original ML inference tests.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
.\.venv-app\Scripts\python.exe -m pip check
.\.venv-app\Scripts\python.exe -m alembic -c backend/alembic.ini heads
```

| Check | Observed outcome |
|---|---|
| Genuine evidence and scale | The trusted historical fixture was ingested into PostgreSQL. The endpoint passed all 111 canonical values in inference-schema order and returned the exact persisted identity and input warnings. For both targets, the endpoint agreed with direct engine output at default and explicit counts 1, 10 and 20. The test checked numeric reconstruction, JSON finiteness, signed feature order and the omitted sum using native transformed contributions. It independently checked resistance scaling through the fitted target transform. |
| Access and runtime | Authentication was required. Unknown and other-owner wafers returned the same 404. Synthetic version records exercised both latest-prediction sort keys and the 409 response when the selected version was incompatible. The missing prediction returned a separate 409. Invalid IDs and feature counts returned 422. The app released its database connection before TreeSHAP. A blocked explanation left liveness responsive and both concurrent inference and explanation calls returned `model_busy`. An absent runtime returned `model_unavailable`. |
| Numerical integrity | Synthetic faults exercised version, recomputed predictions for each target, explained prediction, nonfinite feature contributions, additive reconstruction, remainder, absolute residual, ordering, direction and internal engine errors. Each returned a redacted `explanation_invalid` response. Successful reads preserved all job, wafer, prediction and measurement rows. The response retained causal, acceptance, units and warning limitations. |
| Database and dependencies | The shared PostgreSQL guard verified `stratum_test` and `stratum_test_app`. Its migration round trip and Alembic schema check passed. Alembic listed `0002_batch_metadata (head)` and `pip check` reported `No broken requirements found.` |
| Protected evidence | The model manifest SHA-256 matched its pre-change hash. All seven artifact hashes matched the pre-change hashes and the serialization evidence at `a421017`. Git showed no changes to the protected research or original ML tests. |

The first full run reported 18 failures caused by validating the integer
default as a string. The validator now handles FastAPI's integer default as
well as explicit query text. Accounts, altered predictions and injected
faults are synthetic. The engine bundle and prediction fixture are genuine.

The December 1, 2026 closure rerun of the same commands reported
**141 passed in 16.51 seconds, zero failures or skips, and the same two
TestClient deprecation warnings**. The run included all 22 original ML
tests. PostgreSQL integration used the guarded `stratum_test` database
and `stratum_test_app` role. Alembic reported `0002_batch_metadata (head)`
and `pip check` reported `No broken requirements found.` The manifest and
all seven trusted artifact SHA-256 digests matched the baseline again.
The final source review found no implementation changes necessary.

## Phase 4.3.4 live verification

The user verified local TreeSHAP on two existing application wafers. Both
responses used trusted model `1.0.0` and matched the latest persisted wafer
and prediction identities and both stored property values. Each target
returned ten leading contributions at `top_n=10`. The user checked the
omitted-feature sum, additive reconstruction, and reported absolute
residual. The manual inference fixture reproduced the Notebook 17 result.

| Observation | Wafer ID | Prediction ID |
|---|---|---|
| Manual inference fixture | `410375aa-18d3-4a11-89d2-9329822956ef` | `18cf424d-b89a-4fb8-86cc-12fbffe71da0` |
| Historical wafer V612558718 | `a2d3b4a7-627e-4ebc-b602-df39959f52be` | `b2d06761-1d22-423f-bfb5-51dd5777e947` |

All values below use dataset units. The permitted reconstruction error
for each target is `1e-10 + 1e-5 × abs(reference)`. In all four cases
the stored and explained values were equal.

| Observation and target | Stored and explained | Base | Reconstructed | Absolute error | Permitted error | Result |
|---|---:|---:|---:|---:|---:|---|
| Fixture thickness | 152.1706085205078 | 152.19647216796875 | 152.17085101665361 | 0.00024249614580185153 | 0.0015217061852050783 | Pass |
| Fixture resistance | 0.002884051762521267 | 0.0028978352255316967 | 0.002884051831190263 | 6.866899627047673e-11 | 2.8940517625212673e-08 | Pass |
| V612558718 thickness | 150.79783630371094 | 152.19647216796875 | 150.7980275300706 | 0.0001912263596750563 | 0.0015079784630371096 | Pass |
| V612558718 resistance | 0.0029088386800140142 | 0.0028978352255316967 | 0.002908838704533141 | 2.4519126746308517e-11 | 2.9188386800140145e-08 | Pass |

| Additional live request | User-observed outcome |
|---|---|
| `top_n=1` | HTTP 200, one leading feature per target. |
| Omitted `top_n` | HTTP 200, default of ten leading features per target. |
| `top_n=21` | HTTP 422, `validation_error`. |
| Unknown wafer | HTTP 404, `not_found`. |
| No authentication | HTTP 401. |

The user separately ran read-only PostgreSQL queries on the application
database with a transaction-local owner context. Account totals stayed the
same after all explanation requests.

| Table | Before | After |
|---|---:|---:|
| `ingestion_jobs` | 2 | 2 |
| `wafers` | 21 | 21 |
| `predictions` | 21 | 21 |
| `measurements` | 0 | 0 |

The user saved the genuine responses as
`data/processed/stratum-local-explanation.json` and
`data/processed/stratum-historical-explanation.json`. Both paths are Git-ignored.
[PowerShell 7 walkthrough](api_contracts.md#verify-stored-explanations-with-powershell-7)

### Independent review of saved responses

Offline validation matched both wafer and prediction UUIDs and the two
stored estimates to the prior wafer list and historical detail evidence.
The two exports matched fresh engine explanations from the genuine fixture
and the saved historical wafer inputs. For all four explanations, the
review checked finite JSON numbers, ten unique leading features,
descending absolute contributions, direction and missing-input flags,
the omitted sum, and reconstruction within the tolerances above. The
native transformed terms and fitted inverse target transform independently
confirmed the contribution sums and the original resistance output scale.
Both exports included the scientific interpretation restrictions. The
updated walkthrough passed a PowerShell 7.7.0 syntax check.

`T_DEP1_PROCESS` had the largest absolute contribution in all four
explanations. For these two observations its contribution decreased fitted
thickness and increased fitted resistance relative to the respective
baselines. This describes only the two model outputs. Physical causality
and a general engineering relationship cannot be inferred from the signs.
Missing inputs had nonzero grouped attributions, which the model can
produce through median imputation and missingness indicators. Input warnings
are heuristic distribution flags. Attributions describe model behavior,
and the estimates support review alongside physical measurements.

## Phase 4.3.3 automated verification

On November 29, 2026, the complete suite ran against local PostgreSQL using
the trusted 1.0.0 bundle. It reported **111 passed, zero failed or skipped,
2 warnings in 11.82 seconds**. This includes the 85 existing cases and 26 new
cases. Both warnings are the existing TestClient deprecations.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
.\.venv-app\Scripts\python.exe -m pip check
.\.venv-app\Scripts\python.exe -m alembic -c backend/alembic.ini heads
```

| Check | Observed outcome |
|---|---|
| Pagination and filters | Synthetic fixtures verified default and maximum page sizes, empty and out-of-range pages, totals under combined filters, inclusive lower and exclusive upper manufacturing time bounds, null manufacturing metadata, stable UUID tie-breaks, latest prediction selection and structured validation errors. SQL instrumentation confirmed the count and wafer page share one statement and the list omits APC JSON. |
| Ownership and availability | All three routes returned 401 without authentication. Two synthetic accounts verified list, counts, equipment/date/job filters and identical 404 bodies for unknown and foreign wafer UUIDs. Wafer list and detail succeeded with the model runtime disabled. Current model returned structured 503 with the engine absent. |
| Persistence and scientific separation | A historical fixture prediction created in the test database round-tripped through the detail API with all 111 canonical inputs, both estimates and full warnings. Synthetic records verified version ordering, legacy warning arrays, nullable metadata, empty measurements and retrieval of an existing physical measurement with provenance. |
| Evidence projection | The current model response matched genuine bundle input columns, configurations, sample count, metrics, baseline comparisons, bootstrap intervals and top global attribution features. It excluded injected private metadata and succeeded while the inference slot was occupied. The manifest and all seven artifact digests matched the committed serialization evidence. |
| Database and dependencies | The shared guard verified database `stratum_test` and non-privileged role `stratum_test_app` for every database integration test. The suite exercised the migration round trip, additive upgrade with persisted data and Alembic schema comparison. Alembic listed `0002_batch_metadata (head)`. `pip check` reported `No broken requirements found.` |

The initial focused run passed 23 cases and failed two test assertions that
expected a UTC string. The database returned equivalent instants with the
session timezone offset. The final tests compare timezone-aware instants.

The closure rerun of the complete suite reported **111 passed, zero failed
or skipped, 2 warnings in 12.10 seconds**. Both warnings were the same
TestClient deprecations. The trusted bundle manifest and all seven file
digests matched the committed evidence again.

The interactive [PowerShell 7 walkthrough](api_contracts.md#verify-existing-wafer-records-with-powershell-7)
passed a syntax check. Automated tests used the dedicated test database.

## Phase 4.3.3 live verification

The user verified the local backend with the existing demonstration account
and inspected the exported JSON. These observations are separate from the
automated `stratum_test` run.

| Check | User-observed result |
|---|---|
| Readiness and wafer counts | Database and model ready. The unfiltered list contained 21 wafers. The historical job filter returned 20 and the manual job filter returned 1. |
| Pagination and list projection | The first two tested pages contained five records each and the final page contained one, with no overlap. The unfiltered export contained 21 unique IDs in descending `created_at` and UUID order and omitted APC snapshots. |
| Equipment | The `equipment_13` filter returned six. A nonexistent equipment value returned a successful empty response. Export distribution was `equipment_1` 6, `equipment_13` 6, `equipment_14` 4, `equipment_2` 3, and `equipment_9` 2. |
| Detail and persistence | Wafer `a2d3b4a7-627e-4ebc-b602-df39959f52be` (source `V612558718`, row 17, `equipment_1`) had all 111 canonical input names, 36 missing APC values, one prediction, and zero physical measurements. Shared metadata, prediction ID, and both property values agreed between list and detail. Stored estimates were thickness `150.79783630371094` and resistance `0.0029088386800140142` in dataset units. |
| Input warnings | Elevated missingness appeared on 21 of 21 wafers and extreme sensor values on 8 of 21. These are input diagnostics. |
| HTTP errors | An unknown wafer returned 404. Invalid pagination and an invalid date range returned 422. Each of the three new routes returned 401 without authentication. |
| Model information | Version `1.0.0`, `dataset_units`, and 1,042 reserved chronological test observations. The final metrics and reference baseline improvements agreed with frozen research results. Aggregate bootstrap intervals and scientific limitations were present. Global TreeSHAP described the final refitted models on 4,165 eligible development observations. |

The response exports are under Git-ignored `data/processed/`. The
[PowerShell 7 walkthrough](api_contracts.md#verify-existing-wafer-records-with-powershell-7)
can be repeated with the same records.

## Phase 4.3.2 automated verification

On November 29, 2026 the complete suite ran in `.venv-app` with the trusted
1.0.0 bundle. It reported **85 passed, zero failed or skipped, 2 warnings
in 10.65 seconds**. This includes the prior 57 tests and 28 new cases.
Both warnings are the existing Starlette test-client deprecations.

```powershell
.\.venv-app\Scripts\python.exe -m pytest backend/tests tests/test_inference.py -q -rs -p no:cacheprovider --tb=short
.\.venv-app\Scripts\python.exe -m pip check
```

| Check | Observed outcome |
|---|---|
| Genuine numerical comparison | Extracted 20 distinct historical source wafers in source order. Each format (original title/semicolon/SPC and prediction-only/comma) used one batch inference call. All 20 rows in each matched individual inference exactly for both properties, equipment and the complete warnings object. |
| Scientific separation and persistence | The inference frame contained exactly the 111 canonical columns in order. Stored sensor JSON, equipment, source identifiers, timestamps, slot, relationships and warning objects were checked against source or engine output. Each upload created 1 job, 20 wafers, 20 predictions and 0 measurements. |
| Identity, access and recovery | Identical concurrent uploads yielded 201 and 200 with identical response bodies and a single inference call. Replaying with the engine offline succeeded. Changed bytes/options or the same source under another key returned 409. Foreign job lookup gave 404. Lookup of a synthetic failed job limited its 60 diagnostic entries to 50 safe messages and indicated truncation. Anonymous requests to all four routes gave 401. |
| CSV and transport failures | Synthetic cases exercised missing/duplicate/extra columns, field counts, quoting, encoding, timestamps, invalid/nonfinite numerics, duplicate wafer IDs, null sensors/equipment, BOM, unknown equipment, file and row limits, chunked oversize and incomplete multipart. A quoted multiline lot retained its text and one-based row position. A stray quote in the following row returned the correct diagnostic. Detailed diagnostics stopped at 50 and suppressed raw invalid cell values. |
| Atomicity and availability | A synthetic prediction constraint violation left zero job, wafer, prediction and measurement rows. Retrying the key succeeded. The unavailable model and occupied shared inference slot returned separate 503 codes. |
| Schema and dependencies | The guarded PostgreSQL fixture tested the migration round trip and Alembic metadata comparison on `stratum_test` at `0002_batch_metadata`. `pip check` reported `No broken requirements found.` |

The first expanded run reported a teardown error and two subsequent failures:
the limit-test fixture removed shared app-state settings during cleanup. Restoring
the underlying state entries corrected the fixture. Generated historical and
prediction-only CSVs are Git-ignored. Test accounts, modified CSVs and injected
failures are synthetic.

### Final pre-commit rerun

The same pytest command passed **85 tests in 12.17 seconds**, with zero
failures, zero skips and the same two test-client deprecation warnings.
The streaming guard returned 413 for an unfinished file as soon as file
bytes exceeded the configured cap, even below the multipart envelope cap.
The migration test carried a synthetic single-wafer job, wafer and prediction
from `0001_backend` to `0002_batch_metadata`. Existing IDs, relationships,
APC JSON, equipment and prediction values survived, and the added metadata
columns were null. Alembic detected no pending operations on `stratum_test`.
The bundle manifest and seven file digests matched the evidence at `df3cd29`.

## Phase 4.3.2 manual verification

The user executed these checks against the local application and independently
verified the resulting PostgreSQL records. These observations are separate from
the automated `stratum_test` run.

| Check | User-observed result |
|---|---|
| Setup | Application migration reached `0002_batch_metadata` (head). The backend readiness check and Swagger passed. Both genuine 20-wafer subsets were generated. |
| Upload and replay | The historical upload returned 201 and its identical keyed retry returned 200 with an identical response. Job `b7f3d172-b1f3-46ba-9cd8-f56e5f8d3fab` succeeded with 20 records, 20 succeeded and 0 failed. |
| Direct inference | Both predictions and the complete warning object matched direct individual inference for every row. The stored model version was `1.0.0`. |
| Predicted ranges | Mean thickness ranged from `150.79783630371094` to `153.83839416503906`. Mean resistance ranged from `0.002854985184967518` to `0.0029088386800140142`. Both use dataset units. All 20 predictions carried heuristic input warnings. The warning semantics exclude calibrated uncertainty and quality-failure classification. |
| PostgreSQL persistence | One batch job, 20 wafers, 20 predictions and zero measurement records. Each wafer stored exactly 110 APC JSONB fields and a separate equipment value. Source wafer identities, batch timestamps and slot were preserved. Queries after `COMMIT` without a new owner scope returned zero visible rows. |
| Rejected synthetic CSV | HTTP 422 with `csv_validation_error`. Row 3, column `AMPS_TARGET_20_90_DELTA_DEP1`, code `invalid_number`, and `truncated=false`. Database totals stayed at 2 jobs, 21 wafers, 21 predictions and 0 measurements. |
| Schema and template | Both endpoints returned 200. The template returned `text/csv` with attachment filename `stratum-inputs.csv`, 111 unique expected columns including equipment, zero missing or extra columns and zero data rows. |

[PowerShell walkthrough](api_contracts.md#verify-a-genuine-csv-upload-with-powershell)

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

- Later gates. Verify analytics denominators and missing groups, browser workflows and error states, replay repeat/resume, container startup, and independent inference in the deployment environment.

## LLM evaluation protocol
Create at least 12 labeled questions covering actual predictions, warning meaning, local attribution sign, final metrics, measured vs predicted distinction, small subgroup, unavailable units, absent data, no causal diagnosis, no acceptance decision, no confidence claim, prompt injection/foreign owner access. Build expected facts programmatically from authorized evidence; require numeric tolerance matching displayed precision and valid evidence IDs, correct abstention when missing, zero unsupported claims of causality/acceptance. Record per-case expected/actual, factual pass and citation pass, overall counts and failure examples. Human review of semantic claims; deterministic checks for numbers/IDs. Mock provider tests separate from actual LLM evaluation. Do not invent pass rates.
