# Operational analytics

Phase 4.5.1B summarizes persisted workspace evidence for the authenticated owner. The workspace can contain historical observations and demonstration submissions. These descriptive statistics characterize the selected workspace records. The fixed chronological research evaluation has its own [Model Analytics evidence inventory](model_analytics.md). [API routes](api_contracts.md#operational-analytics-phase-451b) · [Live verification](deployment_guide.md#phase-451b-user-verification)

## Evidence inventory

| Database source | Meaning and association | Eligibility and denominator | Provenance and unavailable states |
| --- | --- | --- | --- |
| `wafers` joined to `ingestion_jobs` using owner and originating job ID | One persisted wafer. Equipment and runstart are stored wafer metadata. The job's `source_type` gives its ingestion channel. | Every selected wafer contributes once to the cohort and exactly one channel. Exact equipment, runstart bounds and ingestion channel apply at wafer selection. | Source wafer IDs and manufacturing metadata can be absent or caller-supplied. Manual, upload and replay identify ingestion paths. The upload channel can include prediction CSVs and historical-format CSVs. The API offers channel filtering. Authenticity of an original historical row cannot be established from the channel. |
| `predictions` on wafer and owner | The latest persisted prediction by descending `created_at`, then descending UUID. The optional version filter applies to this selected row. | Version composition uses selected predictions. Numeric target summaries require a finite, positive value. The prediction-free count is a valid part of the unfiltered cohort. | The persisted version is independent of the model currently loaded in the API. Missing predictions contribute to the wafer denominator when no version is selected. |
| `measurements` on wafer and owner | At most one physical attachment. Only the two recorded means enter operational property and error summaries. | Attachment coverage uses the cohort. Each available target is finite and positive. Pairs additionally need the selected prediction's valid value for the same target. Each target has its own denominator. | Attachment presence and target availability differ. Invalid legacy values become unavailable. Physical measurement provenance is available through Wafer Explorer. Its legacy quality and stability columns are excluded from recorded label statistics. |
| `quality_observations` on wafer and owner | At most one canonical record, with four independent quality fields and a separate stability field. | Observation presence and each field's coverage use the cohort. Good and bad shares use each field's known-label count. Stable and unstable shares use the known stability count. The nine cross-tab cells use the cohort. | Null labels and absent observations are unavailable. Legacy measurement labels, component labels and numeric values contribute no inferred overall label. The API preserves recorded disagreements. Quality provenance is available through Wafer Explorer and is separate from both the upload channel and physical provenance. |
| Selected `predictions.warnings` | Persisted heuristic input warning object with boolean `has_warning` and an array of nonempty string `codes`. The flag agrees with whether the array is nonempty. | Available and unavailable shares use selected predictions. Flagged, clear, per-code and other-code shares use available warning records, counted once per wafer for each condition. | Legacy arrays, missing keys and malformed or inconsistent objects are unavailable. Duplicate codes on a row count once. Recognized codes retain their original meaning. Wafers carrying any unrecognized code contribute to `other_codes`. Codes overlap, so counts can sum to more than the flagged wafer count. These are inference warnings about inputs. Defects and manufacturing quality come from separate evidence. |
| Frozen research evaluation | Fixed historical test evidence maintained by Model Analytics. | The research test partition and its published denominators apply in that feature. | Operational endpoints read PostgreSQL workspace evidence exclusively. |

All metrics use the same selected cohort in one response. The owner is part of each join. The latest prediction is selected **before** version filtering, so an older prediction cannot satisfy a requested version. The database uniquely constrains physical and quality evidence to one row per wafer. Verification links carry both evidence IDs without exposing APC inputs, attachment payloads or raw datasets. Phase 4.5.2A reuses these rules for [bounded equipment summaries](equipment_analytics.md).

## Filters

Both routes accept the following query keys. Omitted filters are null in the response.

| Key | Validation and meaning |
| --- | --- |
| `equipment` | Exact, case-sensitive persisted identifier, 1–255 characters. Blank values and ASCII control characters are invalid. |
| `runstart_from`, `runstart_before` | Inclusive lower and exclusive upper manufacturing runstart. Use `YYYY-MM-DDTHH:mm:ss` with optional 1–6 fractional digits. Offsets and `Z` are invalid. The upper bound must follow the lower bound. Either date bound excludes records with unavailable runstart. The source clock is timezone-naive. Application timestamps have no role in this filter. |
| `model_version` | 1–32 characters, starting with an ASCII letter or digit, followed by ASCII letters, digits, dots, underscores, pluses or hyphens. An exact match to the selected latest prediction. An unknown valid version returns an empty cohort. |
| `ingestion_source` | Optional `manual`, `upload` or `replay`. Filters the originating job channel. In the unfiltered source composition, other persisted job types are counted under `other`. |

Quality also accepts `trend_interval` of `day`, `week` or `month` (default `month`), `trend_limit` from 1 to 60 (default 24), and `investigation_limit` from 0 to 50 per target (default 10). Unsupported keys and invalid values receive the structured 422 response.

## Exact response fields

All counts are non-negative integers. The shared `Proportion` object is `{count, denominator, proportion}`. It reports a fraction in [0, 1], or null for a zero denominator. Metric values are JSON numbers or null. Versions and source IDs are strings, record IDs are UUIDs, and manufacturing timestamps are local ISO strings without offsets.

### Overview and common metadata

Both routes provide `filters` (all effective inputs) and `cohort` containing:

- `wafer_count`
- `prediction_association` equal to `latest_persisted_prediction`
- `prediction_order` equal to `["created_at_desc", "id_desc"]`
- `output_scale` equal to `dataset_units`

Overview returns `ingestion_sources` with counts for `manual`, `upload`, `replay`, `other`, and `coverage` with these `Proportion` fields using the full wafer denominator:

- `selected_prediction`, `no_prediction`, `measurement_record`, `any_pair`
- `quality_observation`, `known_overall_quality`, `known_stability`, `recorded_overall_bad`, `any_warning`

### Detailed quality response

| Object | Fields |
| --- | --- |
| `coverage` | Overview coverage plus `thickness_measured`, `resistance_measured`, `both_measured`, `thickness_paired`, `resistance_paired`, `no_measurement_record`, `no_valid_measurement` and `no_quality_observation`. A legacy attachment with two unusable targets counts as a record with no valid measurement. |
| `model_versions` | `prediction_count`, `distinct_version_count`, `mixed_versions`, `versions[{model_version, prediction_count}]`, `limit` (50), `omitted_version_count`, `omitted_prediction_count`. Sorted by count descending, version text ascending in PostgreSQL C collation on a tie. |
| `recorded_quality` | Keys `quality_thickness`, `quality_resistance`, `quality_resistivity`, `quality_overall`. Each has `good_count`, `bad_count`, `unavailable_count`, and `Proportion` objects `known`, `good_among_known`, `bad_among_known`. Good + bad + unavailable equals the cohort. |
| `recorded_stability` | `stable_count`, `unstable_count`, `unavailable_count`, and `Proportion` objects `known`, `stable_among_known`, `unstable_among_known`. Stable + unstable + unavailable equals the cohort. |
| `quality_stability` | Nine `{quality_overall, stable_state, wafers}` cells in order good, bad, unavailable, with inner ordering stable, unstable, unavailable. `wafers` is a `Proportion` using the full cohort. |
| `warnings` | `selected_prediction_count`; `Proportion` objects `available`, `unavailable`, `any_warning`, `no_warning`, `other_codes`; and `codes` containing `Proportion` objects for `ELEVATED_MISSINGNESS`, `EXTREME_SENSOR_VALUES`, `UNKNOWN_EQUIPMENT` and `MISSING_EQUIPMENT`. |
| `paired` | `bias_convention` equal to `predicted_minus_measured`, and the two target objects `mean_thickness` and `mean_resistance` described below. |
| `trends` | `time_basis` equal to `manufacturing_runstart`, `interval`, `limit`, `unavailable_timestamp_count`, `eligible_bucket_count`, `omitted_bucket_count`, `omitted_wafer_count`, and `buckets` described below. |
| `investigation` | `selection` equal to `largest_absolute_error_then_wafer_id_asc`, `signed_error_convention` equal to `predicted_minus_measured`, `limit_per_target`, plus `mean_thickness` and `mean_resistance`, each with `eligible_count`, `omitted_count` and `items`. |

### Paired prediction errors

For valid prediction `p` and attached measurement `m`, let `e = p − m`. Wafer Explorer's existing per-wafer `signed_residual` keeps the reverse convention, `m − p`. The per-target object (including its copy in each trend bucket) contains:

| Field | Definition |
| --- | --- |
| `paired_count` | Count of selected-wafer rows with both finite positive target values. |
| `mae` | Mean absolute `e` over the pairs. |
| `rmse` | Square root of the mean squared `e` over the pairs. |
| `bias` | Mean `e` over the pairs, matching scientific evaluation. |
| `mape_percent` | 100 times the mean of `abs(e) / abs(m)` for a finite positive measured denominator. Invalid or zero legacy measurements are unavailable for pairing, consistent with Wafer Explorer. |
| `mape_count`, `mape_excluded_count` | MAPE denominator and difference between paired count and MAPE count. With the current pair rule, every eligible pair contributes to MAPE and the excluded count is zero. A valid MAPE can exceed the JSON float range, in which case the metric is null and the denominator remains visible. |
| `paired_model_version_count`, `mixed_versions` | Distinct model versions among this target's pairs and whether more than one contributed. The cohort-level flag can differ. |

Database double subtraction follows the stored values and cannot overflow for two positive finite doubles. PostgreSQL numeric accumulation prevents double overflow during squaring and aggregation. Numeric conversion preserves round-trip precision, including a power-of-two rescaling step for subnormal values. A missing denominator or result outside the finite JSON float range yields null. True zero error remains zero. Target-valued fields are expressed in their original dataset scales. Absolute errors across the two targets are not interchangeable, and physical units remain unverified. The API reports small samples with their counts, so selectively attached measurements and mixed model versions are visible when interpreting the numbers. It omits R-squared, statistical significance and calibrated individual uncertainty.

### Temporal and investigation detail

Buckets use manufacturing runstart on the source's local clock. Each interval is inclusive from `start` up to the next day, the next Monday for a week, or the first day of the next calendar month. A date filter can clip a boundary bucket's members. Buckets are populated only where the cohort contains a dated wafer. For long ranges the newest `trend_limit` populated buckets are returned in chronological order. `omitted_bucket_count` and `omitted_wafer_count` describe older dated rows. Undated rows remain in unfiltered coverage and in eligible pairs. They contribute to `unavailable_timestamp_count` and no bucket.

Each bucket has `start`, `wafer_count`, `selected_prediction_count` and both target objects. A target gives `predicted_count`, `measured_count`, `predicted_mean`, `measured_mean`, `paired_predicted_mean`, `paired_measured_mean` and `paired_metrics`. Predicted and measured means use their own available populations. Use the two paired means with `paired_metrics.paired_count` to compare matched populations. A bucket without target observations or pairs retains null for the corresponding means and errors.

Investigation lists the largest absolute errors independently per target with ascending wafer UUID on a tie. Each item contains `wafer_id`, `source_wafer_id`, `equipment`, `runstart`, `prediction_id`, `measurement_id`, `model_version`, `predicted_value`, `measured_value`, `signed_error`, `absolute_error`, `has_warning`, `warning_codes`, `has_other_warning_codes`, `quality_observation_id` and `quality_overall_available`. The parent key supplies the target. Unsupported warning codes collapse into `has_other_warning_codes`. For unavailable warnings, all three warning fields are null. A limit of zero omits the items and still reports eligibility. These are deterministic high-error references for Wafer Explorer. Their selection biases them toward high errors. When there are omitted pairs they cannot be used to reconstruct full-cohort error metrics.

## Query and security

The existing authenticated owner transaction uses PostgreSQL repeatable-read and read-only for both endpoints. Owner predicates and owner-consistent joins operate alongside forced RLS. Each response sees one evidence snapshot across all its queries. JWT account lookup happens before that snapshot. Responses are marked `Cache-Control: no-store`. The API serves evidence reads during a model outage and retains existing database error responses. Model execution, files and APC input payloads are outside the queries.

Overview executes one aggregate evidence SELECT. Quality uses one summary SELECT, one grouped version SELECT, one grouped trend SELECT and up to two limited reference SELECTs. It runs the same reusable SQL cohort in each statement with the same snapshot. The lateral latest-prediction lookup uses the wafer key backed by the wafer/version uniqueness index, then sorts a wafer's candidate predictions by timestamp and UUID. The equipment and owner indexes already exist. Unique measurement and quality wafer keys support the attachment joins. The trend query finds the latest occupied buckets before computing numeric metrics for those buckets. Application memory receives aggregate and bounded detail rows. Database work still scales with the owner's selected history, including the cost of enumerating eligible buckets and pairs to report accurate totals. This phase adds no indexes or schema changes. [Test and query-plan evidence](testing_report.md#phase-451b-operational-analytics)

## Scientific interpretation and acceptance

Recorded good proportions use only known labels and are descriptive workspace statistics. Stability and quality can disagree. Warnings reflect conditions the model detected in inputs. The API's workspace evidence supports engineering review without automatic acceptance, predicted quality, a production yield estimate or evidence of validated live factory operation. Sparse, selectively attached or mixed-version data limit interpretation.

Phases 4.5.1B and 4.5.1C are complete and accepted following genuine owner verification on December 8, 2026. The detailed response supplies the monitoring sections. The channel panel identifies its separate overview snapshot. Target-specific contributing versions are shown when they can be determined from the cohort version inventory or the bounded pair references. The paired version count remains visible when some identifiers are unavailable. Browser acceptance showed that an additional genuine receipt increased recorded evidence coverage. The owner confirmed paired errors for both targets remained the same. The full Phase 4.5.1 is complete and accepted. [Live API acceptance and independent arithmetic](testing_report.md#phase-451b-live-acceptance) · [Browser acceptance](testing_report.md#phase-451c-live-browser-acceptance)

Phase 4.5.2A is complete and accepted. For `equipment_1` and `equipment_14`, the owner verified Equipment Analytics against equipment-filtered Quality Monitoring, overview and wafer details, then compared the filtered quality metrics with independent SQL/Python arithmetic. [Equipment live acceptance and arithmetic](testing_report.md#phase-452a-live-api-acceptance)
