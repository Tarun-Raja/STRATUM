# STRATUM — repository instructions

## Mission
Build the academic MVP of Development and Evaluation of a Virtual Metrology System for Semiconductor Process Quality Monitoring around the existing evaluated ML system. Read docs/application_requirements.md, system_architecture.md, database_design.md, api_contracts.md, implementation_plan.md, model_documentation.md, research_objectives.md, experimental_evolution.md, testing_report.md and deployment_guide.md before implementation. Existing source and JSON contracts take precedence over proposed specifications; report conflicts rather than guessing.

## Non-negotiable constraints
- Do not modify research notebooks, frozen hyperparameters, split logic, research results, model registry, inference engine or model artifacts without explicit approval. No test-driven model tuning or bias correction. Do not delete existing work. Never overwrite model version 1.0.0.
- Use `ml.inference.StratumInferenceEngine` and verified `ml/artifacts/1.0.0/`. Load once at startup. No retraining on requests. Never load user-uploaded pickle/joblib files. Fail readiness when artifacts or runtime are incompatible. Preserve recorded versions; do not silently bypass checks.
- Use actual JSON evidence and genuine historical data; never fabricate metrics, observations, quality labels, citations, test passes or deployments. Synthetic software tests must be labeled. Do not expose raw research files through public static routes.
- Predictions are dataset units, not verified physical units. No predicted accept/reject, calibrated confidence, causal diagnosis, automatic process changes or claims of savings. Separate measured quality and predicted properties. Missing subgroup is not zero error.
- No secrets in Git, frontend or logs. Keep raw data, model binaries and fixture ignored. Use environment variables and `.env.example`. Respect user ownership on every query.
- Work only on feature/application-mvp branch. Inspect git status before changes; do not reset, force push, commit or push without user approval. Work in small testable phases; report changed files, actual commands/output, failures and next steps. Stop at phase gate unless explicitly instructed to continue.
- Prefer simple working vertical slices, no Kubernetes/Redis or speculative services. Do not introduce another ML framework. Keep docs updated and distinguish proposed from implemented.
