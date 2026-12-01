import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { research } from '../features/landing/research'

function committedJson(relativePath: string) {
  return JSON.parse(readFileSync(resolve(process.cwd(), '..', relativePath), 'utf8'))
}

it('projects aggregate public research content from the committed split and final evaluation', () => {
  const split = committedJson('docs/split_manifest.json')
  const evaluation = committedJson('ml/results/final_model_evaluation.json')
  expect(research.observations).toBe(split.split_summary.total_records)
  expect(research.apcInputs).toBe(split.numeric_apc_feature_count)
  expect(research.purgedAtValidationBoundary).toBe(split.split_summary.purged_training_records)
  expect(research.development).toBe(evaluation.partition_summary.eligible_development_records)
  expect(research.reserved).toBe(evaluation.partition_summary.final_test_records)
  expect(evaluation.model_configurations.mean_resistance.include_equipment).toBe(true)
  for (const [index, target] of ['mean_thickness', 'mean_resistance'].entries()) {
    const evidence = evaluation.selected_model_comparison.find((row: Record<string, string>) => row.Target === target)
    expect(research.targets[index]).toMatchObject({
      mape: evidence['Final Test MAPE (%)'],
      baseline: evidence['Reference Baseline'],
      improvement: evidence['MAE Improvement (%)'],
    })
  }
})

it('matches the public development example to the committed verification ledger', () => {
  const ledger = readFileSync(resolve(process.cwd(), '../docs/testing_report.md'), 'utf8')
  const sample = research.example
  expect(ledger).toContain(sample.sourceWafer)
  expect(ledger).toContain(`| Mean thickness | ${sample.predictedThickness} | ${sample.measuredThickness} |`)
  expect(ledger).toContain(`| Mean resistance | ${sample.predictedResistance} | ${sample.measuredResistance} |`)
  expect(ledger).toContain('its contribution decreased fitted')
  expect(ledger).toContain('thickness and increased fitted resistance')
})
