# STRATUM

**Development and Evaluation of a Virtual Metrology System for Semiconductor Process Quality Monitoring**

STRATUM is an academic virtual metrology project for AlCu physical vapor deposition. Its completed research estimates mean film thickness and mean sheet resistance from process data using two frozen XGBoost regression models. Both were evaluated on 1,042 reserved chronological records from 590 lots. Bundle version `1.0.0` provides reproducible inference, heuristic input warnings, and TreeSHAP explanations. [Model documentation](docs/model_documentation.md)

Predictions are in dataset units. External validation, physical units, operational availability of prediction-time inputs, and engineering acceptance thresholds remain unverified. Warnings are heuristic, measured quality is separate from regression output, and feature attributions describe model behavior without establishing physical causality.

## Application status

Phase 4.2 provides a local FastAPI backend with PostgreSQL and Alembic, registration and bearer-token authentication, Swagger UI, and liveness and readiness checks. Startup verifies the trusted model bundle and loads it once per process. PostgreSQL enforces ownership for job, wafer, prediction, and measurement records. [Backend setup](backend/README.md) · [Testing evidence](docs/testing_report.md)

Phase 4.3 implements single-wafer prediction, batch CSV ingestion, wafer history, local TreeSHAP and physical measurement attachment. The user verified the Phase 4.4.1 research site and protected workspace and the Phase 4.4.2 Virtual Metrology workflows. Phase 4.4.3 is complete. The user verified the live Wafer Explorer workflows and accepted the final refinements. Phase 4.4.4, the read-only Model Analytics workspace at `/app/models`, is complete following the user's final visual and functional acceptance. [Final acceptance](docs/testing_report.md#phase-444-final-user-acceptance)

Phase 4.5.1A is complete and accepted. An authenticated owner can attach one immutable recorded quality and stability observation independently of physical measurements. The user verified the application migration and genuine historical attachment. [Live acceptance](docs/testing_report.md#phase-451a-live-acceptance) · [Evidence design](docs/quality_evidence.md)

Phase 4.5.1B is complete and accepted as of December 8, 2026. Authenticated overview and quality endpoints summarize persisted workspace coverage, recorded quality and stability, input warnings, paired errors and manufacturing trends. [Analytics contracts](docs/operational_analytics.md) · [Live acceptance](docs/testing_report.md#phase-451b-live-acceptance)

Phase 4.5.1C and the full Phase 4.5.1, Quality Monitoring, are complete and accepted as of December 8, 2026. The owner verified `/app/quality`, inspected an existing receipt and attached a second genuine historical observation through Wafer Explorer. The updated dashboard reflected the added quality and stability evidence. [Browser acceptance](docs/testing_report.md#phase-451c-live-browser-acceptance)

Phase 4.5.2A, Equipment Analytics backend, is complete and accepted. The owner verified the authenticated inventory, pagination, equipment evidence and drill-downs, and independently audited both targets for two equipment groups. Phase 4.5.2B, Equipment Analytics frontend, is next. [API contract](docs/equipment_analytics.md) · [Live acceptance](docs/testing_report.md#phase-452a-live-api-acceptance)

## Dataset

**Source:** Infineon Technologies semiconductor manufacturing dataset

**Dataset:** Advanced Process Control and Statistical Process Control Data for Thickness Prediction of AlCu and WTi Metal Layers in Semiconductor Manufacturing

**Version:** 2 (October 2026)

**Source URL:** https://zenodo.org/records/23442538

**AlCu records:** 5,208

**Columns:** 178

The original CSV is excluded from Git. Download it from Zenodo and place it in:

`data/raw/apc_spc_AlCu_inputs_outputs.csv`

## Project Type

Individual final-year minor project (3 credits).

## Reference

Mevic, A., Laber, A., & Krivic, S. (2025).
Application of Multi-Output Regression and Feature Selection Methods in Semiconductor Manufacturing.
ECAI 2025.

https://doi.org/10.3233/FAIA251482
