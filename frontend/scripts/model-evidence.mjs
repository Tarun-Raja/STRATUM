import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { URL, fileURLToPath } from 'node:url'
import process from 'node:process'

const root = new URL('../../', import.meta.url)
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const serial = json('ml/results/model_serialization.json')
assert.equal(serial.model_version, '1.0.0')
function result(name) {
  const data = json('ml/results/' + name + '.json')
  assert.equal(data.dataset_sha256, serial.dataset_sha256, name)
  return data
}
const final = result('final_model_evaluation')
const manifest = json('docs/split_manifest.json')
assert.equal(manifest.dataset_sha256, serial.dataset_sha256)
const split = manifest.split_summary
const baseline = result('thickness_baselines')
const ridge = result('thickness_linear_ridge')
const bounded = result('thickness_linear_robustness')
const forest = result('thickness_random_forest')
const boosting = result('thickness_xgboost')
const selectedRow = (data, name) => {
  assert.equal(data.evaluation_partition, 'validation')
  assert.equal(data.validation_records, split.validation_records)
  const row = data.results.find(row => row.Model === name)
  assert.ok(row, name)
  return { name, mae: row.MAE, r2: row.R2 }
}

function targetEvidence(target) {
  const opt = result(target.replace('mean_', '') + '_optimisation')
  assert.equal(opt.selection_partition, 'original_training_chronological_cv')
  assert.equal(opt.assessment_partition, 'original_validation')
  assert.equal(opt.validation_records, split.validation_records)
  const config = serial.model_configurations[target]
  assert.deepEqual(opt.selected_candidate, config)
  assert.deepEqual(final.model_configurations[target], config)
  const rows = key => final[key].filter(row => row.Target === target)
  const pair = rows('paired_comparison')[0]
  assert.equal(pair.Candidate, config.name)
  const subgroup = (row, label) => ({
    label, n: row.Records, mae: row.MAE, bias: row.Bias, small: row['Small Subgroup'],
  })
  const groups = [
    ...rows('measured_quality_subgroups').map(r => ({ kind: r['Subgroup Type'], ...subgroup(r, r.Group) })),
    ...rows('warning_error_summary').map(r => ({ kind: r.Warning, ...subgroup(r, r.Group) })),
    ...rows('monthly_summary').map(r => ({ kind: 'Month', ...subgroup(r, r.Month) })),
    ...rows('equipment_summary').map(r => ({ kind: 'Equipment', ...subgroup(r, r.equipment) })),
  ]
  const folds = opt.fold_summary.map(f => {
    const r = opt.fold_results.find(r => r.Fold === f.fold && r.Candidate === config.name)
    assert.equal(r['Validation Records'], f.validation_records)
    return { fold: f.fold, train: f.training_records, validation: f.validation_records, purged: f.purged_records,
      start: f.validation_start, end: f.validation_end, rounds: r.selected_boosting_rounds, mae: r.MAE }
  })
  return {
    config, transformed: serial.fitting_summary.find(r => r.Target === target)['Transformed Features'],
    baselines: rows('final_test_metrics').filter(r => r['Model Type'] === 'Historical Baseline').map(r => ({ name: r.Model, mae: r.MAE })),
    paired: { reference: pair.Reference, point: pair['MAE Improvement (%)'], lower: pair['Improvement Lower CI (%)'],
      upper: pair['Improvement Upper CI (%)'], level: pair['Confidence Level'], repetitions: pair['Bootstrap Repetitions'],
      clusters: pair.Clusters, unit: final.bootstrap_configuration.primary_cluster, method: final.bootstrap_configuration.method },
    quantiles: rows('error_percentiles').map(r => ({ percentile: r.Percentile, value: r['Absolute Error'] })),
    groups, folds, meanCvMae: opt.selected_mean_cv_mae,
    boostingCandidates: opt.cv_summary.filter(r => r.Algorithm === 'XGBoost').map(row => {
      const candidate = opt.candidates.find(c => c.name === row.Candidate)
      assert.equal(row.Folds, folds.length)
      return { name: row.Candidate, mae: row.Mean_CV_MAE, equipment: candidate.include_equipment,
        missing: candidate.parameters.missing_strategy, depth: candidate.parameters.max_depth }
    }),
    validation: target === 'mean_thickness' ? [
      ...baseline.results.map(r => selectedRow(baseline, r.Model)), selectedRow(ridge, ridge.best_sensor_model),
      selectedRow(bounded, bounded.best_model), selectedRow(forest, forest.best_model), selectedRow(boosting, boosting.best_model),
      { name: config.name + ' (refined, APC only)', mae: opt.selected_validation_mae, r2: opt.selected_validation_r2 },
    ] : opt.assessment_results.map(r => ({ name: r.Candidate, mae: r.MAE, r2: r.R2 })),
  }
}

const evidence = {
  version: serial.model_version, split, development: final.partition_summary.eligible_development_records,
  testLots: final.partition_summary.final_test_lots,
  smallGroup: final.protocol.minimum_subgroup_records_for_interpretation,
  absentEquipment: final.equipment_coverage.development_equipment_absent_from_test,
  ridge: { cases: bounded.original_problem_records, squaredErrorShare: bounded.original_problem_squared_error_pct, bound: bounded.best_clip_bound },
  agreement: serial.global_explainability.cross_target_comparison,
  targets: { mean_thickness: targetEvidence('mean_thickness'), mean_resistance: targetEvidence('mean_resistance') },
}
const path = fileURLToPath(new URL('../src/features/analytics/evidence-1.0.0.json', import.meta.url))
const output = JSON.stringify(evidence, null, 2) + '\n'
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), evidence)
else writeFileSync(path, output)
