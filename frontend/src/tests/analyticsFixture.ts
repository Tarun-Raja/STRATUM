// Synthetic responses for software tests only. Production never imports this fixture.
import type { AnalyticsModel, Feature } from '../features/analytics/model'

function features(scale: number): Feature[] {
  return Array.from({ length: 10 }, (_, index) => ({
    feature: 'SYNTHETIC_APC_' + (index + 1), mean_absolute_contribution: (10 - index) * scale,
    relative_importance_percent: 10 - index,
  }))
}

export const analyticsModel: AnalyticsModel = {
  model_version: '1.0.0', targets: ['mean_thickness', 'mean_resistance'],
  output_scale: 'dataset_units', physical_unit_verified: false,
  input_requirements: { required_columns: ['TEST_APC', 'equipment'], apc_feature_count: 1 },
  target_configurations: {
    mean_thickness: { name: 'XGB-4', algorithm: 'XGBoost', include_equipment: false, input_columns: ['TEST_APC'], missing_strategy: 'median' },
    mean_resistance: { name: 'RES-XGB-2', algorithm: 'XGBoost', include_equipment: true, input_columns: ['TEST_APC', 'equipment'], missing_strategy: 'median' },
  },
  final_evaluation: {
    partition: 'reserved_chronological_final_test', sample_count: 20,
    metrics: {
      mean_thickness: { mae: 1.25, rmse: 2, r2: .6, mape_percent: .9, bias: -.04 },
      mean_resistance: { mae: 2e-5, rmse: 3e-5, r2: .55, mape_percent: .8, bias: 6e-6 },
    },
    reference_baselines: {
      mean_thickness: { name: 'Equipment Mean', mae: 2, mae_improvement_percent: 37.5 },
      mean_resistance: { name: 'Global Mean', mae: 4e-5, mae_improvement_percent: 50 },
    },
    bootstrap: { primary_cluster: 'lot', method: 'percentile', confidence_level: .95, repetitions: 2000, intervals: [
      { target: 'mean_thickness', model: 'XGB-4', metric: 'MAE', point_estimate: 1.25, lower: 1.1, upper: 1.4, valid_replicates: 2000, clusters: 12 },
      { target: 'mean_thickness', model: 'Equipment Mean', metric: 'MAE', point_estimate: 2, lower: 1.8, upper: 2.2, valid_replicates: 2000, clusters: 12 },
      { target: 'mean_resistance', model: 'RES-XGB-2', metric: 'MAE', point_estimate: 2e-5, lower: 1.8e-5, upper: 2.2e-5, valid_replicates: 2000, clusters: 12 },
    ] },
  },
  global_explainability: { method: 'Native XGBoost TreeSHAP', population: 'eligible_combined_development',
    sample_count: 100, top_features: { mean_thickness: features(.1), mean_resistance: features(.000001) } },
  limitations: ['Synthetic test limitation.'],
}
