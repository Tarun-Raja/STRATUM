# Ordered implementation plan and gates
Do not attempt every module in one agent run. Stop after each gate and report commands, results and remaining blockers.

1. **Phase 4.1 complete.** The repository audit established the trusted bundle, engine contract, and baseline inference results.
2. **Phase 4.2 complete.** Configuration, SQLAlchemy sessions, migration `0001_backend`, authentication, database ownership constraints and policies, health endpoints, and model startup are implemented. The gate passed on real PostgreSQL and the user verified the local application at head. This phase uses per-process, per-peer login throttling and one model inference slot per process. Model readiness requires a locally trusted bundle and a process restart after correcting a failed startup. The owner-scoped tables and helpers are ready for API integration. [Testing evidence](testing_report.md)
3. **Phase 4.3.1 complete.** Automated tests and the user's live API and PostgreSQL checks verified single-wafer prediction, persistence and keyed replay. The regression suite also covered conflicts, concurrent retries, owner isolation and rollback. [Testing evidence](testing_report.md)
   **Phase 4.3.2 complete.** Authenticated CSV upload, batch inference, job lookup, portable schema and template passed automated verification. The user also verified the application migration to `0002_batch_metadata`, the genuine 20-wafer historical upload and replay, the exact agreement with direct inference, and PostgreSQL persistence and owner isolation. [Testing evidence](testing_report.md#phase-432-manual-verification)

   **Phase 4.3.3 complete.** The authenticated wafer list, wafer detail and current model information endpoints passed the complete regression suite. The user verified the three routes with the existing demonstration account and checked the exported responses. [Automated verification](testing_report.md#phase-433-automated-verification) and [live verification](testing_report.md#phase-433-live-verification)

   **Phase 4.3.4 complete.** The owner-scoped local TreeSHAP endpoint explains the latest persisted prediction with the matching trusted bundle. The full regression suite, the user's live verification on two existing wafers, and the independent review of both exports passed. [API and walkthrough](api_contracts.md#local-treeshap-phase-434) and [testing evidence](testing_report.md#phase-434-automated-verification)

   **Phase 4.3.5 complete.** The owner-scoped API attaches one physical observation per wafer and compares available measured targets against the latest persisted prediction. The closure regression, live demonstration-account checks, independent export review, and user-executed read-only PostgreSQL checks passed. [API and walkthrough](api_contracts.md#physical-metrology-phase-435), [automated verification](testing_report.md#phase-435-automated-verification), and [live verification](testing_report.md#phase-435-live-verification)
4. **Phase 4.4.1 complete.** Public research story, shared design system, API-backed authentication, protected shell, Overview and research documentation. The user approved the refined cinematic landing page and creative direction and confirmed live authentication and verification of genuine backend data in the workspace. [Frontend setup](../frontend/README.md) · [Acceptance evidence](testing_report.md#phase-441-user-acceptance)

   **Phase 4.4.2 Virtual Metrology frontend complete.** The user verified single-wafer prediction and batch CSV ingestion with the genuine development fixture, including the persisted batch job lookup. The final picker refinement keeps successful import provenance separate from the editable input and the submitted prediction snapshot. [Demo instructions](../frontend/README.md#live-virtual-metrology-demonstration) · [Live evidence](testing_report.md#phase-442-user-live-verification)

   **Phase 4.4.3 complete.** The user verified the live Wafer Explorer workflows and accepted the final refinements. [Final acceptance](testing_report.md#phase-443-final-user-acceptance) · [Automated evidence](testing_report.md#targeted-presentation-refinements)

   **Phase 4.4.4 complete.** The user confirmed final visual and functional acceptance of Model Analytics. The workspace provides read-only final-test performance, paired bootstrap, global attribution, configuration, subgroup diagnostics, experiments and chronological methodology. [Final acceptance](testing_report.md#phase-444-final-user-acceptance) · [Evidence inventory](model_analytics.md)

   **Phase 4.5.1A complete and accepted.** The user verified the backup and application migration, genuine historical attachment, identical keyed replay and cross-session persistence. [Live acceptance](testing_report.md#phase-451a-live-acceptance)

   **Phase 4.5.1B, Operational Monitoring and Aggregation APIs, is complete and accepted as of December 8, 2026.** The aggregate endpoints are authenticated and owner scoped. [Contract](operational_analytics.md) · [Live acceptance and automated evidence](testing_report.md#phase-451b-operational-analytics) · [Read-only walkthrough](deployment_guide.md#phase-451b-user-verification)

   **Phase 4.5.1C, Quality Monitoring frontend and observed quality workflow, is complete and accepted.** On December 8, 2026 the owner verified the dashboard, the existing receipt, a new genuine attachment and its updated aggregates. **The full Phase 4.5.1, Quality Monitoring, is complete and accepted.** [Browser acceptance](testing_report.md#phase-451c-live-browser-acceptance)

   **Phase 4.5.2A, Equipment Analytics backend, is complete and accepted.** The owner verified the live inventory, pagination, evidence, drill-downs and filters, and completed independent paired arithmetic audits for two groups. [API contract](equipment_analytics.md) · [Live acceptance](testing_report.md#phase-452a-live-api-acceptance)

   **Phase 4.5.2B, Equipment Analytics frontend, is next.** The workspace will consume the bounded group summaries and use existing routes for detail.
5. Automation: local historical replay command, approved source path, staged measurement attachment, repeat/resume without duplicates. Gate: run twice, verify counts unchanged and predictions preceded measurement attachment in replay workflow. Clearly simulated timestamps.
6. Grounded assistant: evidence builder, provider adapter, JSON response validation, factual cases, UI. Gate: execute evaluation with real provider if configured; otherwise report provider blocked, only mocked plumbing tests counted.
7. Integration/release: regression suite, container dependency verification, compose startup, migrations, live browser test, build script, documentation, presentation evidence. Cloud only if verified and credentials available. Record actual outcomes and limitations.

   **Phase 4.7 visual refinement candidates.** These are nonblocking follow-up ideas for the accepted Quality Monitoring workspace.

   - Balance the overview coverage grid.
   - Shorten default percentage formatting.
   - Improve exact-number presentation.
   - Improve the readability of values in matched-pair charts.
   - Use sticky identifying columns in wide analytical tables where appropriate.

Deadline priority: complete a working local vertical slice before expanding polish. Do not trade correctness for feature count. No additional research notebooks required. Commit at user-approved gates only.
