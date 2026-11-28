# Model documentation
Authoritative sources: ml/results/final_model_evaluation.json, model_serialization.json, inference_schema.json, and local bundle metadata. Values below are from uploaded JSON; backend reads live trusted bundle, not these rounded values.

## Frozen model metrics
| Target | Candidate | MAE | RMSE | R² | MAPE % | baseline improvement % |
|---|---|---:|---:|---:|---:|---:|
| mean_thickness | XGB-4 | 1.193554609 | 1.555422097 | 0.5839070531 | 0.7861786269 | 39.11730291 |
| mean_resistance | RES-XGB-2 | 2.423790665e-05 | 3.232887192e-05 | 0.5701504703 | 0.8362032646 | 39.58395866 |

4,165 development / 1,042 reserved chronological test records; 590 test lots. Reference baselines: thickness Equipment Mean, resistance Global Mean. No test-based selection.

## Integration
`StratumInferenceEngine(bundle_path)`; `predict_one(dict)`, `predict_batch(DataFrame)`, `explain_one(dict, top_n=10)`, `get_model_information()`, `validate_inputs(DataFrame)`. Catch InputValidationError and PredictionError. All 110 APC columns + equipment required; nullable values permitted, no unexpected columns. Thickness excludes equipment; resistance includes equipment and inverse target scaling. Use schema JSON for canonical order. Warnings are heuristic. Model bundle version 1.0.0; no raw data required at runtime.

Runtime pins: python=3.14.3, numpy=2.5.4, pandas=3.1.0, scipy=1.18.1, scikit-learn=1.9.1, xgboost=3.4.1, joblib=1.6.0

Bundle bytes: 949583. Global SHAP explanation population: 4165 development records. Preserve attribution scope and original output scale.

## Limitations
- The complete dataset was previously examined during exploratory analysis.
- The reserved test partition is not independent external validation.
- Model configurations were selected during prior development experiments.
- Bootstrap intervals are conditional on the fitted models and resampling assumptions.
- Lot and batch resampling do not capture all temporal and manufacturing dependencies.
- Bootstrap intervals do not quantify individual prediction uncertainty.
- Measured quality subgroup analyses are retrospective and descriptive.
- Regression predictions are not wafer acceptance classifications.
- Input warning thresholds are heuristic rather than calibrated.
- Small subgroups have limited interpretability.
- Feature attribution does not establish physical causality.
- Global explainability results from Notebook 15 describe development-stage fitted models.
- Prediction-time APC feature availability requires independent operational verification.
- Physical measurement units and official engineering acceptance thresholds are not established.
- Computational benchmarks are specific to the local environment.
- No test-based model optimisation or model replacement was performed.
