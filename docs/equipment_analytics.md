# Equipment Analytics API

Phase 4.5.2A is complete and accepted. `GET /api/v1/analytics/equipment` summarizes persisted evidence by equipment for the authenticated owner. It uses the same cohort, coverage, canonical labels, warnings and paired metrics as [operational analytics](operational_analytics.md). The owner verified five groups across 24 wafers and completed independent two-target arithmetic audits for `equipment_1` and `equipment_14`. Phase 4.5.2B, Equipment Analytics frontend, is next. [Live acceptance](testing_report.md#phase-452a-live-api-acceptance) · [Owner walkthrough](deployment_guide.md#phase-452a-equipment-analytics-owner-verification)

## Filters and grouping

The five [cohort filters](operational_analytics.md#filters) are `equipment`, `model_version`, `runstart_from`, `runstart_before` and `ingestion_source`. They use the same validation and semantics as Quality Monitoring. A wafer's latest persisted prediction is selected by descending `created_at` and UUID before the version filter. Date bounds use the timezone-naive manufacturing source clock, include the lower bound and exclude the upper bound. Either bound excludes unavailable timestamps. Ingestion channel comes from the originating job.

Each selected wafer belongs to one group derived from the exact stored `wafers.equipment` value. Case and stored spelling are preserved. SQL NULL is one explicit `equipment: null` group and is separate from every stored string. An omitted equipment filter includes all groups. A supplied identifier selects the exact matching group if present. Blank and control-containing query values fail validation. A legacy stored value that fails query validation can still appear in the inventory. Equipment is wafer metadata for grouping. The machine field, the model's known categories and equipment warning codes are separate. An identifier alone cannot authenticate a physical asset.

`group_limit` is 1–50, default 50. `group_offset` is 0–2147483647, default 0. Groups are ordered by identifier in ascending PostgreSQL C collation, then the null group if present. Paging counts groups. Each page has its own snapshot, so concurrent workspace changes can shift later pages. Use an idle workspace when reconciling multiple requests.

## Exact response fields

| Object | Fields and scope |
| --- | --- |
| `filters` | All five effective cohort filters, with null for omitted values, plus `group_limit` and `group_offset`. |
| `cohort` | Full filtered `wafer_count`, `prediction_association: "latest_persisted_prediction"`, `prediction_order: ["created_at_desc", "id_desc"]` and `output_scale: "dataset_units"`. |
| `inventory` | `order: "equipment_c_asc_nulls_last"`, `total_group_count`, `returned_group_count`, `omitted_group_count`, `returned_wafer_count`, `omitted_wafer_count` and `missing_equipment_wafer_count`. Omitted counts include everything outside the current page, on either side. The missing count covers the full filtered cohort even when the null group is off page. Returned plus omitted wafers equals `cohort.wafer_count`. |
| `groups[]` | `equipment`, `wafer_count`, `coverage`, `ingestion_sources`, `unavailable_runstart_count`, `recorded_quality`, `recorded_stability`, `warnings` and `paired`. |
| `drill_down` | `quality_path: "/api/v1/analytics/quality"` and `wafers_path: "/api/v1/wafers"`. |

The shared objects have the exact [operational analytics fields](operational_analytics.md#exact-response-fields) and use the equipment group as the cohort. In particular:

- `coverage` uses the group wafer count for each `{count, denominator, proportion}` object. It distinguishes the selected prediction, physical attachment, valid thickness and resistance, target-specific pairs, canonical observation, known overall quality, known stability and flagged-wafer coverage. `ingestion_sources` counts `manual`, `upload`, `replay` and `other`.
- `recorded_quality` reports good, bad and unavailable independently for each of the four stored labels. `recorded_stability` reports stable, unstable and unavailable. Known-field coverage uses all wafers in the group. Good and bad shares use the known count for that label. Stable and unstable shares use the known stability count.
- `warnings` partitions selected predictions into available and unavailable persisted warning evidence. Flagged (`any_warning`), clear (`no_warning`), four recognized codes and `other_codes` use available warnings as their denominator. Codes can overlap. `coverage.any_warning` reports the same flagged count with the full group as denominator.
- `paired` reports paired count, MAPE eligible and excluded counts, contributing version count and mixed-version indication for each target. MAE, RMSE, MAPE percent and signed bias (predicted minus measured) use the existing finite positive pair rules and numeric safeguards. Genuine zero stays zero. Undefined or out-of-range results are null. Each target uses its own original dataset scale. Physical units remain unverified.

An empty cohort returns HTTP 200 with zero counts and `groups: []`. An offset past the last group also returns `groups: []`, with full cohort counts and all selected groups and wafers reported as omitted. Proportions with a zero denominator are null.

## Investigation and execution

For a named group accepted by the equipment filter, use the group equipment identifier and the other effective cohort filters with the quality path. Drop the equipment page parameters. Quality Monitoring at `/app/quality` accepts those same cohort filters and shows trends, the quality–stability cross-tab and bounded highest-error references. Use a reference `wafer_id` with `/api/v1/wafers/{id}` or `/app/wafers/{id}`. For the Wafer Explorer registry at `/app/wafers`, carry the equipment and date bounds. Registry filters do not include analytical model version or ingestion channel, so that registry can show a broader group. The existing drill-down routes have no filter for SQL NULL equipment. An unfiltered registry can be paged and its records checked for null equipment, and the wider quality response can surface eligible references with null equipment. These routes also retain their existing equipment query validation.

The endpoint executes one set-based SQL evidence statement within the authenticated read-only repeatable-read owner transaction. PostgreSQL shares the selected cohort between the group inventory and page aggregation. Metric aggregation is limited to the selected groups. Inventory and selected-cohort work still scales with the filtered owner history. Application memory receives at most 50 aggregate groups. Explicit owner predicates, owner-consistent joins, forced RLS, `Cache-Control: no-store` and shared 401, 422, 503 and redacted 500 responses apply. Persisted evidence remains readable during a loaded-model outage. Database reads require no inference, SHAP or APC payloads. [Query-plan evidence](testing_report.md#phase-452a-equipment-analytics-backend)

Known-label good shares describe recorded evidence. Manufacturing yield and acceptance require separate evidence. Quality, stability and warnings refer to separate observations. Low pair counts, selective attachments and mixed model versions limit interpretation. Group ordering is descriptive identifier order. For cohort-wide paired errors, use the wafer-weighted calculations in `/api/v1/analytics/quality`.
