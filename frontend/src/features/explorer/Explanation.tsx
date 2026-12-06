import { useCallback, useState } from 'react'
import { Button, Select } from '../../components/ui/controls'
import { DataTable, Failure, Loading } from '../../components/ui/data'
import { ApiError, apiRequest, workspaceApi } from '../../lib/api/client'
import type { Target } from '../../lib/api/contracts'
import { useAuth } from '../auth/useAuth'
import { useResource } from '../workspace/useResource'
import { Facts, Identifier, Diagnostics } from './Evidence'
import type { Attribution, Explanation, WaferDetail } from './contracts'
import { targets, targetNames } from './contracts'
import { delta, headline } from './format'

function Contributions({ data }: { data: Attribution }) {
  const rows = [...data.top_features.map(f => ({ name: f.feature, value: f.contribution })), { name: 'Remaining features (sum)', value: data.other_feature_contribution }]
  const extent = Math.max(...rows.map(row => Math.abs(row.value)))
  return <><figure className="wafer-chart"><figcaption><h3>Signed contributions</h3>
    <p className="hint">Left decreases and right increases the fitted output. Each target has its own linear scale in dataset units.</p></figcaption>
    <div className="wafer-chart-axis"><span>{delta(-extent)}</span><span>0</span><span>{delta(extent, true)}</span></div>
    <ol>{rows.map(({ name, value }) => <li key={name}><div className="wafer-chart-label"><span>{name}</span>
      <span>{delta(value, true)}</span></div><div className="wafer-track" aria-hidden="true">
        <i className={value < 0 ? 'negative' : 'positive'} style={{ width: (extent ? Math.abs(value) / extent * 50 : 0) + '%' }} /></div></li>)}</ol>
    </figure><details className="wafer-disclosure"><summary>Exact contributions and source values</summary>
      <DataTable caption="Ranked raw-input contributions" headings={['Raw input', 'Input value', 'Direction', 'Contribution', 'Absolute magnitude']}>
        {data.top_features.map(f => <tr key={f.feature}><th scope="row">{f.feature}</th><td>{f.input_missing ? 'null · missing' : f.input_value}</td>
          <td>{f.direction.replaceAll('_', ' ')}</td><td>{String(f.contribution)}</td><td>{String(f.absolute_contribution)}</td></tr>)}
      </DataTable></details></>
}

function ReferenceModels() {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(token => workspaceApi.model(token, signal)), [authorized])
  const [state, retry] = useResource(load)
  if (state.kind === 'error') return <Failure onRetry={retry}>{state.message}</Failure>
  if (state.kind === 'loading') return <Loading>Loading model evidence</Loading>
  return <Facts entries={[['Currently loaded version', state.data.model_version], ...targets.map((t): [string, string] =>
    [targetNames[t] + ' MAE reference', state.data.final_evaluation.reference_baselines[t].name])]} />
}

export function ExplanationPanel({ wafer, refreshDetail }: { wafer: WaferDetail; refreshDetail: () => void }) {
  const [target, setTarget] = useState<Target>('mean_thickness')
  const [count, setCount] = useState(10)
  const [references, setReferences] = useState(false)
  const { authorized } = useAuth()
  const latest = wafer.prediction_history[0]!
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    const response = await apiRequest<Explanation>('/api/v1/wafers/' + encodeURIComponent(wafer.id) + '/explanation?top_n=' + count, { token, signal, timeoutMs: 60_000 })
    if (response.wafer_id !== wafer.id || response.prediction_id !== latest.id || response.model_version !== latest.model_version ||
        response.top_n !== count || response.output_scale !== 'dataset_units' ||
        !targets.every(t => response.explanations?.[t]?.target === t && Array.isArray(response.explanations[t].top_features))) {
      throw new ApiError(200, 'invalid_response', 'Explanation and stored prediction do not match. Refresh the wafer record.')
    }
    return response
  }), [authorized, wafer.id, latest.id, latest.model_version, count])
  const [state, retry] = useResource(load)
  const result = state.kind === 'data' ? state.data : undefined
  const data = result?.explanations[target]
  return <section className="wafer-panel wafer-stack"><header className="wafer-toolbar"><div><h2>Local TreeSHAP</h2>
    <p className="hint">Latest persisted prediction · matching model required</p></div>
    <label>Top features<Select value={count} onChange={e => setCount(Number(e.target.value))}>{Array.from({ length: 20 }, (_, i) => <option key={i}>{i + 1}</option>)}</Select></label></header>
    <div className="wafer-targets" role="group" aria-label="Explanation target">{targets.map(t => <Button key={t} variant={target === t ? 'primary' : 'secondary'}
      aria-pressed={target === t} onClick={() => setTarget(t)}>{targetNames[t]}</Button>)}</div>
    {state.kind === 'loading' && <Loading>Generating local explanation</Loading>}
    {state.kind === 'error' && <><Failure onRetry={retry}>{state.message}</Failure><Button variant="secondary" onClick={refreshDetail}>Refresh wafer record</Button></>}
    {data && result && <><div className="wafer-summary"><Facts entries={[['SHAP model baseline', headline(data.base_prediction, target)], ['Fitted prediction', headline(data.prediction, target)]]} /></div>
      <p className="hint">Labels are rounded. The chart uses the full contribution values.</p>
      <Contributions data={data} /><h3>Additive reconstruction</h3>
      <Facts entries={[['Remaining feature contribution', delta(data.other_feature_contribution, true)], ['Total feature contribution', delta(data.total_feature_contribution, true)],
        ['Reconstructed prediction', headline(data.reconstructed_prediction, target)], ['Absolute reconstruction error', delta(data.reconstruction_error)],
        ['Associated prediction', <Identifier value={result.prediction_id} />], ['Model version', result.model_version]]} />
      <details className="wafer-disclosure"><summary>Exact baseline and reconstruction values</summary>
        <Facts entries={[['SHAP model baseline', data.base_prediction], ['Fitted prediction', data.prediction],
          ['Remaining feature contribution', data.other_feature_contribution], ['Total feature contribution', data.total_feature_contribution],
          ['Reconstructed prediction', data.reconstructed_prediction], ['Absolute reconstruction error', data.reconstruction_error]]} />
      </details>
      <p className="hint">Reconstruction error measures numerical agreement between the additive sum and the fitted prediction. Physical prediction error requires an observed measurement.</p>
      <h3>Method and interpretation</h3><p>{data.method}. {data.aggregation}. {data.interpretation_warning}</p>
      <p className="hint">The SHAP baseline is the model’s starting output for the additive explanation. Research MAE improvements use separately evaluated reference predictors.</p>
      <details className="wafer-disclosure" onToggle={e => setReferences(e.currentTarget.open)}><summary>Current model and research references</summary>{references && <ReferenceModels />}</details>
      <details className="wafer-disclosure"><summary>Interpretation restrictions</summary><p>{result.interpretation}</p><ul>{result.interpretation_restrictions.map(s => <li key={s}>{s}</li>)}</ul></details>
      <Diagnostics warnings={{ ...result.warnings }} /></>}
  </section>
}
