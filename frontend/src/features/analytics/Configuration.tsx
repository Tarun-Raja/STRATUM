import { DataTable } from '../../components/ui/data'
import type { Target } from '../../lib/api/contracts'
import archive from './evidence-1.0.0.json'
import type { AnalyticsModel } from './model'

const settings = {
  n_estimators: 'Boosting rounds in the final refit',
  max_depth: 'Maximum depth of a tree',
  learning_rate: 'Shrinkage applied to each boosting step',
  min_child_weight: 'Minimum sum of instance Hessians in a child',
  subsample: 'Fraction of training observations sampled per round',
  colsample_bytree: 'Fraction of features sampled per tree',
  reg_alpha: 'L1 penalty on leaf weights',
  reg_lambda: 'L2 penalty on leaf weights',
  gamma: 'Minimum loss reduction required to split',
  random_state: 'Reproducibility seed',
} as const

export function Configuration({ model, target }: { model: AnalyticsModel; target: Target }) {
  const config = model.target_configurations[target]
  const saved = archive.targets[target]
  return <section className="ma-block"><h2>{config.name} configuration</h2>
    <p>{config.algorithm} regression · loaded bundle {model.model_version} · read-only inspection</p>
    <dl className="ma-facts">
      <div><dt>Required request columns</dt><dd>{model.input_requirements.required_columns.length}</dd></div>
      <div><dt>Numerical APC inputs</dt><dd>{model.input_requirements.apc_feature_count}</dd></div>
      <div><dt>Raw inputs to this model</dt><dd>{config.input_columns.length}</dd></div>
      <div><dt>Equipment feature</dt><dd>{config.include_equipment ? 'Included' : 'Excluded'}</dd></div>
      <div><dt>Numerical imputation</dt><dd>{config.missing_strategy}</dd></div>
    </dl>
    {model.model_version === archive.version && <>
      <h3>Saved preprocessing</h3><p>The fitted pipeline replaces missing APC readings with development medians and adds indicators for columns observed missing during fitting. It preserves empty input columns. The transformed matrix has <strong>{saved.transformed} features</strong>.</p>
      <p>{config.include_equipment ? 'Equipment uses most-frequent imputation and one-hot encoding. Unknown categories are permitted with a warning. ' : 'Equipment is required by the dual-target request and excluded from this estimator. '}
        {target === 'mean_resistance' ? 'Resistance is standardized using the fitted training-target mean and scale, then inverse-transformed to the original dataset scale for reporting.' : 'Thickness is fitted directly on its original dataset scale without target standardization.'}</p>
      <h3>Configured hyperparameters</h3><p>Version {archive.version} research configuration. These settings governed fitting. Tree splits and leaf weights were learned from development observations.</p>
      <DataTable caption="Frozen XGBoost hyperparameters" headings={['Hyperparameter', 'Value', 'Role']}>
        {(Object.keys(settings) as (keyof typeof settings)[]).map(key => <tr key={key}><th scope="row">{key}</th><td>{saved.config.parameters[key]}</td><td>{settings[key]}</td></tr>)}
      </DataTable></>}
    <details><summary>Manufacturing inputs used by this target ({config.input_columns.length})</summary>
      <ul className="ma-inputs">{config.input_columns.map(col => <li key={col}>{col}</li>)}</ul></details>
  </section>
}
