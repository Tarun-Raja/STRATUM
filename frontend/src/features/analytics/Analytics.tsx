import { useCallback, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { Empty, Failure, Loading, PageHeader, Status } from '../../components/ui/data'
import { formatCount } from '../../lib/format'
import type { Target } from '../../lib/api/contracts'
import { useAuth } from '../auth/useAuth'
import { useResource } from '../workspace/useResource'
import { Configuration } from './Configuration'
import { Explainability } from './Explainability'
import { Chronology, Diagnostics, Evolution } from './History'
import { Performance } from './Performance'
import archive from './evidence-1.0.0.json'
import { readAnalyticsModel, targetLabels } from './model'
import type { AnalyticsModel } from './model'
import { Precision } from './visuals'
import './analytics.css'

const sections = {
  overview: 'Overview', performance: 'Performance', attribution: 'Explainability', configuration: 'Configuration',
  errors: 'Error analysis', evolution: 'Experiments', methodology: 'Methodology',
}
type Section = keyof typeof sections
const href = (section: Section, target: Target) => '?section=' + section + '&target=' + target

function Overview({ model }: { model: AnalyticsModel }) {
  const evaluation = model.final_evaluation
  return <section className="ma-block ma-overview"><h2>Loaded model</h2>
    <dl className="ma-facts"><div><dt>Active version</dt><dd>{model.model_version}</dd></div>
      <div><dt>Reserved chronological test</dt><dd>{formatCount(evaluation.sample_count)} <small>observations</small></dd></div>
      <div><dt>Output scale</dt><dd>Dataset units</dd></div></dl>
    <p>Both properties retain their original dataset scales. Physical measurement units remain unverified.</p>
    <h3>Prediction targets</h3>
    <div className="ma-targets">{model.targets.map(t => {
      const config = model.target_configurations[t]
      return <Link key={t} to={href('performance', t)}>
        <div><span>{config.algorithm} / {config.name}</span><h4>{targetLabels[t]}</h4></div>
        <p>{config.input_columns.length} raw inputs{model.model_version === archive.version && <> · {archive.targets[t].transformed} transformed (v{archive.version} research)</>}</p>
        <span>Inspect performance <ArrowUpRight aria-hidden="true" /></span></Link>
    })}</div>
    <h3>Scientific scope</h3><p>One historical AlCu deposition dataset. External factory validation, prediction-time availability of every APC input and individual uncertainty calibration remain open. Predictions support research inspection. Wafer acceptance and industrial savings have not been demonstrated.</p>
    <details><summary>Limitations recorded with this model</summary><ul className="ma-list">{model.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul></details>
  </section>
}

export default function Analytics() {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(token => readAnalyticsModel(token, signal)), [authorized])
  const [state, retry] = useResource(load)
  const [params, setParams] = useSearchParams()
  const key = params.get('section') || 'overview'
  const section: Section = Object.hasOwn(sections, key) ? key as Section : 'overview'
  const historical = ['errors', 'evolution', 'methodology'].includes(section)
  const model = state.kind === 'data' ? state.data : null
  const targets = historical || !model ? (['mean_thickness', 'mean_resistance'] as const) : model.targets
  const requested: Target = params.get('target') === 'mean_resistance' ? 'mean_resistance' : 'mean_thickness'
  const target = targets.includes(requested) ? requested : targets[0] ?? 'mean_thickness'
  const [exact, setExact] = useState(false)
  return <div className="ma">
    <PageHeader title="Model Analytics" description="Inspect the fitted models, their evaluation and the experiments behind them." />
    <nav className="ma-nav" aria-label="Model analytics sections">{(Object.keys(sections) as Section[]).map(name =>
      <Link key={name} aria-current={section === name ? 'page' : undefined} to={href(name, target)}>{sections[name]}</Link>)}</nav>
    <div className="ma-toolbar"><Status tone={model ? 'success' : state.kind === 'error' ? 'warning' : 'neutral'}>
      {model ? 'Model service available · v' + model.model_version : state.kind === 'error' ? 'Loaded model unverified' : 'Checking model service'}</Status>
      {section !== 'overview' && <div className="ma-controls"><div><label htmlFor="ma-target">Target</label><select id="ma-target" value={target} onChange={e => setParams({ section, target: e.target.value })}>
        {targets.map(t => <option key={t} value={t}>{targetLabels[t]}</option>)}</select></div>
        {section !== 'configuration' && <Precision exact={exact} change={setExact} />}</div>}
    </div>
    {state.kind === 'loading' && <Loading>Loading model information</Loading>}
    {state.kind === 'error' && <Failure onRetry={retry}><p>{state.message}</p><p>Historical research for v{archive.version} remains available in Error analysis, Experiments and Methodology.</p></Failure>}
    {model && model.model_version !== archive.version && <p className="ma-notice">Loaded version {model.model_version} differs from research version {archive.version}. Supplementary evidence is available only in the labeled historical sections.</p>}
    {historical ? <>{section === 'methodology' && <Chronology target={target} exact={exact} />}
      {section === 'evolution' && <Evolution target={target} exact={exact} />}
      {section === 'errors' && <Diagnostics target={target} exact={exact} />}</> :
      model && (model.targets.length ? <>
        {section === 'overview' && <Overview model={model} />}
        {section === 'performance' && (model.final_evaluation.sample_count ? <Performance model={model} target={target} exact={exact} /> : <Empty>No final-test observations reported.</Empty>)}
        {section === 'attribution' && <Explainability model={model} target={target} exact={exact} />}
        {section === 'configuration' && <Configuration model={model} target={target} />}
      </> : <Empty>No prediction targets reported by the model service.</Empty>)}
  </div>
}
