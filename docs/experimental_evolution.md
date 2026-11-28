# Experimental evolution and presentation narrative

Use notebooks 01–17 and supplemental 10b/12b as primary evidence; do not fabricate experiment dates. The progression is:

| Stage | Evidence / decision |
|---|---|
| 01–08 | Dataset exploration, missingness, material property relationships, equipment/lot/time, uniformity, chronological lot-aware split. Thickness-only motivation evolved after 323/335 overall bad wafers retained good thickness. |
| 09 | Historical global and equipment means/median established baselines. |
| 10/10b | Unbounded linear/Ridge failures motivated bounded standardisation; two extreme cases accounted for ~98.6% of original Ridge squared error. |
| 11–12 | Random Forest and XGBoost comparisons, feature/equipment ablation, missingness strategy, accuracy/complexity tradeoffs. |
| 12b | Training-only lot-representative statistical tests, Holm adjustment, descriptive associations not causality. |
| 13–14 | Five chronological expanding folds, inner early stopping, frozen thickness and resistance selection; resistance target standardisation. |
| 15 | Gain, permutation and TreeSHAP; shared predictors and local explanations. |
| 16 | Combined development refit, reserved chronological test, lot/batch protection, paired bootstrap, subgroup diagnostics and warning profile. |
| 17 | Reproduction, compressed versioned bundle, exact roundtrip, inference contract, updated global TreeSHAP, automated tests. |

Key final results: thickness MAE 1.1935546, R² 0.583907, MAPE 0.786179%; resistance MAE 2.42379e-5, R² 0.570150, MAPE 0.836203%. Baseline reductions 39.12% and 39.58%. These are not 99% classification accuracy. Paired lot-bootstrap intervals exclude zero under assumptions. No thickness-bad test records, only five resistance-bad; rare failure performance unestablished. Resistance aggregate overprediction; no test-derived correction. Shared relative-error rank correlation ~0.7265. Global final-model attribution rank correlation ~0.89246 on development records; not causal. Distinguish earlier validation explanations from final refitted model explanations. Use exact values from research JSON in presentation. Full data was examined in EDA; final test is reserved chronological, not external independent validation.
