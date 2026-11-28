# Ordered implementation plan and gates
Do not attempt every module in one agent run. Stop after each gate and report commands, results and remaining blockers.

1. Audit existing repo, runtime, git state, ignored artifact availability; run `python -m pytest tests/test_inference.py -v`. Verify model manifest and actual helper signatures. Inspect backend/frontend skeleton. Report conflicts, no edits yet.
2. Backend foundation: config, DB connection, health/readiness, one engine startup, SQLAlchemy models/migrations, auth, owner isolation, `.env.example`. Gate: real PostgreSQL migration and auth/health tests pass. If DB unavailable, report blocked; do not claim SQLite substitutes for PostgreSQL testing.
3. Vertical slice: single prediction, CSV parse/validation, transaction, job/wafer history, explanations, idempotency, measurement attach. Gate: genuine fixture prediction persisted/retrieved, invalid CSV and cross-user checks pass. Extend distinct-record batch order test; handle malformed data and numeric overflow safely. Keep original tests passing.
4. Frontend: shell/auth, upload -> results -> wafer detail, model analytics, then overview/quality/equipment. Gate: browser walkthrough against real API, loading/empty/error states, TypeScript build and tests.
5. Automation: local historical replay command, approved source path, staged measurement attachment, repeat/resume without duplicates. Gate: run twice, verify counts unchanged and predictions preceded measurement attachment in replay workflow. Clearly simulated timestamps.
6. Grounded assistant: evidence builder, provider adapter, JSON response validation, factual cases, UI. Gate: execute evaluation with real provider if configured; otherwise report provider blocked, only mocked plumbing tests counted.
7. Integration/release: regression suite, container dependency verification, compose startup, migrations, live browser test, build script, documentation, presentation evidence. Cloud only if verified and credentials available. Record actual outcomes and limitations.

Deadline priority: complete a working local vertical slice before expanding polish. Do not trade correctness for feature count. No additional research notebooks required. Commit at user-approved gates only.
