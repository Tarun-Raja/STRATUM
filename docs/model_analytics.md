# Model Analytics evidence inventory

The protected `/app/models` workspace inspects a loaded bundle and its fixed research evaluation. All target-valued errors and attributions use the original dataset output scale. Only MAPE, relative improvements and normalized attribution shares use percentages. R² is dimensionless. Signed evaluation bias uses prediction minus observation.

| View | Authoritative source and population | Projection or calculation |
| --- | --- | --- |
| Overview and configuration | Authenticated `GET /api/v1/models/current`, implemented in `backend/app/model_information.py` from the process-local verified engine | Version, available targets, input requirements, target columns, candidate names, missing strategy, output scale, test count and limitations. Only a successful model read identifies a loaded version. |
| Final metrics and reference | Same response, `final_evaluation.metrics` and `reference_baselines`. Fixed reserved chronological test for each target | MAE, RMSE, MAPE, R², signed bias and reference improvement. Absolute reduction subtracts model MAE from reference MAE. |
| Supplementary baselines and paired interval | `ml/results/final_model_evaluation.json`, `final_test_metrics`, `paired_comparison`, `bootstrap_configuration` | All historical baseline MAEs on the same test, and paired relative improvement percentile bounds. Model and reference are evaluated on the same resampled lots. |
| Single-model intervals | Endpoint `final_evaluation.bootstrap` | Filter intervals by target **and** model identifier. Preserve metric scale, point, bounds, clusters and valid replicate counts. |
| Global importance | Endpoint `global_explainability` from the final refit, top ten raw groups per target on eligible development records | Rank by mean absolute grouped attribution. Share denominator includes every raw group for that target. Compare shared features by dimensionless shares. |
| Rank agreement | `ml/results/model_serialization.json`, `global_explainability.cross_target_comparison`; calculation in Notebook 17 | Spearman correlation of the two mean absolute contribution vectors over 110 shared APC inputs. Both top-ten sets in this comparison exclude equipment. Notebook 15 describes an earlier fit. |
| Fitted configuration | `ml/results/model_serialization.json`, `fitting_summary`, `model_configurations`; saved transformations in `ml/preprocessing.py`, `ml/xgboost_models.py`, `ml/resistance_models.py` | Transformed width, rounds, configured hyperparameters and target transformation. |
| Experiment history | `ml/results/thickness_baselines.json`, `thickness_linear_ridge.json`, `thickness_linear_robustness.json`, `thickness_random_forest.json`, `thickness_xgboost.json`, and both target `*_optimisation.json` files | Original-validation MAE and R² for named configurations. Separate mean cross-validation MAE for frozen selection. Outlier concentration comes from the Ridge robustness result. |
| Chronology | `docs/split_manifest.json`, final evaluation `partition_summary`, both optimisation files’ `fold_summary` and selected candidate `fold_results` | Counts, recorded dates, actual expanding-fold sizes and MAEs. Development equals eligible training plus validation. Purged record is excluded. |
| Error diagnostics | Final evaluation `error_percentiles`, `monthly_summary`, `equipment_summary`, `equipment_coverage`, `warning_error_summary`, `measured_quality_subgroups` | Final-test quantiles and descriptive aggregate MAE/bias with counts. Source small-group flags and absent groups are retained. |
| Operational monitoring | Future application analytics | No owner records, measured yield, time savings or live traffic metrics enter these displays. |

The frontend ships a field allowlist generated from aggregate evidence for version 1.0.0. The generator checks the dataset fingerprint and candidate association. It excludes observation examples, raw inputs, local explanations, paths and serialized models. Inspect the historical methodology independently of service availability. Live panels only join supplementary evidence to a matching model version.

The experiment disclosure uses `cv_summary` and `candidates` from each target’s optimisation file. It includes all ten thickness and six resistance XGBoost candidates evaluated on the five original-training folds. The final-test supplementary comparison subtracts fitted MAE from each reference MAE, divides by that reference MAE, and multiplies by 100 for the percentage. Each target and comparison retains its own denominator.

## Interpretation and visual scope

Zero-origin bars compare errors within the selected target. SHAP bars use either target-scale mean absolute contribution or each feature’s share of the full attribution total. The paired interval uses a percentage axis with labeled bounds and a point marker. Named features, printed values, focusable tables and an exact-value control provide alternatives to reading bar lengths. The chronological strip allocates width by observation count, including the one purged record.

The live response exposes ten ranked features per target. The aggregate projection cannot support a beeswarm, dependence plot, wafer-level scatter plot or continuous error trajectory. Monthly and equipment tables use the actual grouped errors and denominators. There is no calibrated individual prediction interval or external factory evaluation. Operational monitoring, quality decisions and industrial savings have no evidentiary basis in these panels.

The testing ledger records the user's authenticated walkthrough and desktop visual approval separately from synthetic browser sessions. [Genuine Model Analytics verification](testing_report.md#genuine-model-analytics-verification)
