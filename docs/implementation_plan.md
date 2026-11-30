# Ordered implementation plan and gates
Do not attempt every module in one agent run. Stop after each gate and report commands, results and remaining blockers.

1. **Phase 4.1 complete.** The repository audit established the trusted bundle, engine contract, and baseline inference results.
2. **Phase 4.2 complete.** Configuration, SQLAlchemy sessions, migration `0001_backend`, authentication, database ownership constraints and policies, health endpoints, and model startup are implemented. The gate passed on real PostgreSQL and the user verified the local application at head. This phase uses per-process, per-peer login throttling and one model inference slot per process. Model readiness requires a locally trusted bundle and a process restart after correcting a failed startup. The owner-scoped tables and helpers are ready for API integration. [Testing evidence](testing_report.md)
3. **Phase 4.3.1 complete.** Automated tests and the user's live API and PostgreSQL checks verified single-wafer prediction, persistence and keyed replay. The regression suite also covered conflicts, concurrent retries, owner isolation and rollback. [Testing evidence](testing_report.md)
   **Phase 4.3.2 complete.** Authenticated CSV upload, batch inference, job lookup, portable schema and template passed automated verification. The user also verified the application migration to `0002_batch_metadata`, the genuine 20-wafer historical upload and replay, the exact agreement with direct inference, and PostgreSQL persistence and owner isolation. [Testing evidence](testing_report.md#phase-432-manual-verification)

   **Phase 4.3.3 complete.** The authenticated wafer list, wafer detail and current model information endpoints passed the complete regression suite. The user verified the three routes with the existing demonstration account and checked the exported responses. [Automated verification](testing_report.md#phase-433-automated-verification) and [live verification](testing_report.md#phase-433-live-verification)

   **Phase 4.3.4 complete.** The owner-scoped local TreeSHAP endpoint explains the latest persisted prediction with the matching trusted bundle. The full regression suite, the user's live verification on two existing wafers, and the independent review of both exports passed. [API and walkthrough](api_contracts.md#local-treeshap-phase-434) and [testing evidence](testing_report.md#phase-434-automated-verification)

   **Phase 4.3.5 next.** Physical Metrology Integration. [Proposed routes](api_contracts.md#proposed-routes-for-later-phases)
4. Frontend: shell/auth, upload -> results -> wafer detail, model analytics, then overview/quality/equipment. Gate: browser walkthrough against real API, loading/empty/error states, TypeScript build and tests.
5. Automation: local historical replay command, approved source path, staged measurement attachment, repeat/resume without duplicates. Gate: run twice, verify counts unchanged and predictions preceded measurement attachment in replay workflow. Clearly simulated timestamps.
6. Grounded assistant: evidence builder, provider adapter, JSON response validation, factual cases, UI. Gate: execute evaluation with real provider if configured; otherwise report provider blocked, only mocked plumbing tests counted.
7. Integration/release: regression suite, container dependency verification, compose startup, migrations, live browser test, build script, documentation, presentation evidence. Cloud only if verified and credentials available. Record actual outcomes and limitations.

Deadline priority: complete a working local vertical slice before expanding polish. Do not trade correctness for feature count. No additional research notebooks required. Commit at user-approved gates only.
