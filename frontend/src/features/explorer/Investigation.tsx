import { useCallback, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { ArrowLeft } from 'lucide-react'
import { Input } from '../../components/ui/controls'
import { Empty, Failure, Loading, PageHeader } from '../../components/ui/data'
import { ApiError, apiRequest } from '../../lib/api/client'
import { useAuth } from '../auth/useAuth'
import { groupFor } from '../metrology/inputs'
import { useModelSchema } from '../metrology/useModelSchema'
import type { JobView } from '../metrology/contracts'
import { useResource } from '../workspace/useResource'
import type { WaferDetail } from './contracts'
import { Diagnostics, Facts, Identifier, Timestamp } from './Evidence'
import { ExplanationPanel } from './Explanation'
import { headline } from './format'
import { Measurements } from './Measurements'
import { QualityEvidence } from './QualityEvidence'
import './explorer.css'

const sections = { overview: 'Overview', inputs: 'Process inputs', history: 'Prediction history', explanation: 'Explainability', measurements: 'Measurements', quality: 'Quality Evidence' }

function Job({ id }: { id: string }) {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(token => apiRequest<JobView>('/api/v1/jobs/' + encodeURIComponent(id), { signal, token })), [authorized, id])
  const [state, retry] = useResource(load)
  if (state.kind === 'loading') return <Loading>Loading ingestion job</Loading>
  if (state.kind === 'error') return <Failure onRetry={retry}>{state.message}</Failure>
  const job = state.data
  return <Facts entries={[['Source type', job.source_type], ['Job status', job.status], ['Records', job.record_count], ['Succeeded', job.succeeded_count], ['Failed', job.failed_count]]} />
}

function Overview({ wafer: w }: { wafer: WaferDetail }) {
  const [showJob, setShowJob] = useState(false)
  return <section className="wafer-panel wafer-stack"><h2>Manufacturing record</h2>
    <Facts entries={[
      ['Source wafer ID', w.source_wafer_id], ['Lot', w.lot], ['Batch ID', w.bat_id], ['Equipment', w.equipment], ['Machine', w.machine], ['Slot', w.slot],
      ['Processing start', <Timestamp value={w.runstart} label="Processing start" />], ['Processing end', <Timestamp value={w.runend} label="Processing end" />], ['Batch start', <Timestamp value={w.batchstart} label="Batch start" />], ['Batch end', <Timestamp value={w.batchend} label="Batch end" />],
    ]} /><p className="hint">Manufacturing timestamps retain the source clock. Its timezone is unverified.</p>
    <h2>Ingestion record</h2><Facts entries={[
      ['Internal wafer UUID', <Identifier value={w.id} />], ['Source record key', <Identifier value={w.source_record_key} />], ['Source row', w.source_row],
      ['Ingestion job', <Identifier value={w.job_id} />], ['Application creation time', <Timestamp value={w.created_at} label="Application creation time" />],
    ]} /><details className="wafer-disclosure" onToggle={e => setShowJob(e.currentTarget.open)}><summary>Ingestion job details</summary>{showJob && <Job id={w.job_id} />}</details>
  </section>
}

function Inputs({ wafer }: { wafer: WaferDetail }) {
  const [schema, retry] = useModelSchema()
  const [search, setSearch] = useState('')
  const stored = Object.keys(wafer.inputs).filter(name => name !== 'equipment')
  const names = [...new Set([...(schema.kind === 'data' ? schema.data.apc_features.filter(name => stored.includes(name)) : []), ...stored])]
  const missing = names.filter(name => wafer.inputs[name] === null).length
  const found = names.filter(name => name.toLowerCase().includes(search.trim().toLowerCase()))
  const groups = new Map<string, string[]>()
  for (const name of found) {
    const group = groupFor(name)
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(name)
  }
  return <section className="wafer-panel wafer-stack"><h2>Stored process inputs</h2>
    <p className="hint">Read-only canonical snapshot. Group names organize feature prefixes for browsing. Their physical classifications are unverified.</p>
    <Facts entries={[['Equipment identifier', wafer.inputs.equipment ?? 'null · missing'], ['Available APC inputs', names.length - missing], ['Missing APC inputs', missing]]} />
    {schema.kind === 'error' && <Failure onRetry={retry}>Schema order unavailable. Showing stored inputs. {schema.message}</Failure>}
    <label>Find a feature<Input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Feature name" /></label>
    {found.length === 0 && <Empty>No matching feature names.</Empty>}
    {[...groups].map(([group, keys]) => <details className="wafer-disclosure" key={group + Boolean(search.trim())} open={search.trim() ? true : undefined}>
      <summary>{group} <span>{keys.length} inputs</span></summary>
      <dl className="wafer-inputs">{keys.map(name => <div key={name}><dt>{name}</dt><dd>{wafer.inputs[name] ?? 'null · missing'}</dd></div>)}</dl>
    </details>)}
    {wafer.prediction_history[0] && <Diagnostics warnings={wafer.prediction_history[0].warnings} />}
  </section>
}

function History({ wafer }: { wafer: WaferDetail }) {
  return <section className="wafer-panel wafer-stack"><h2>Persisted predictions</h2><p className="hint">Newest first by creation time, then prediction UUID. Values in dataset units are rounded for display.</p>
    {!wafer.prediction_history.length && <Empty>No persisted predictions.</Empty>}
    {wafer.prediction_history.map((p, index) => <article className="wafer-record wafer-stack" key={p.id}><h3>{index === 0 ? 'Latest persisted prediction' : 'Earlier prediction'}</h3>
      <Facts entries={[['Mean thickness', headline(p.predictions.mean_thickness, 'mean_thickness')], ['Mean resistance', headline(p.predictions.mean_resistance, 'mean_resistance')], ['Model version', p.model_version],
        ['Prediction ID', <Identifier value={p.id} />], ['Prediction creation time', <Timestamp value={p.created_at} label="Prediction creation time" />]]} />
      <details className="wafer-disclosure"><summary>Exact prediction values</summary>
        <Facts entries={[['Mean thickness', p.predictions.mean_thickness], ['Mean resistance', p.predictions.mean_resistance]]} />
      </details><Diagnostics warnings={p.warnings} />
    </article>)}</section>
}

function Detail({ id }: { id: string }) {
  const { authorized } = useAuth()
  const [params] = useSearchParams()
  const { state } = useLocation()
  const registryQuery = typeof state?.registryQuery === 'string' ? '?' + state.registryQuery : ''
  const section = params.get('section') ?? 'overview'
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    const w = await apiRequest<WaferDetail>('/api/v1/wafers/' + encodeURIComponent(id), { token, signal })
    if (w.id !== id || w.output_scale !== 'dataset_units' || !w.inputs || !Array.isArray(w.prediction_history) ||
        !Array.isArray(w.measurements) || !Array.isArray(w.measurement_comparisons) ||
        (w.quality_observation !== null && (w.quality_observation?.wafer_id !== id || !w.quality_observation.provenance))) {
      throw new ApiError(200, 'invalid_response', 'The backend returned an inconsistent wafer record.')
    }
    return w
  }), [authorized, id])
  const [detail, refresh] = useResource(load)
  const w = detail.kind === 'data' ? detail.data : undefined
  return <div className="wafer-view"><Link className="wafer-back" to={'/app/wafers' + registryQuery}><ArrowLeft aria-hidden="true" />Back to registry</Link>
    <PageHeader title={w?.source_wafer_id ?? 'Wafer detail'} description={w ? 'Wafer investigation · ' + w.id : 'Persisted wafer investigation'} />
    {detail.kind === 'loading' && <Loading>Loading wafer detail</Loading>}
    {detail.kind === 'error' && <Failure onRetry={refresh}>{detail.message}</Failure>}
    {w && <><nav className="wafer-sections" aria-label="Investigation sections">{Object.entries(sections).map(([key, label]) =>
      <Link key={key} to={{ search: key === 'overview' ? '' : '?section=' + key }} state={state} aria-current={section === key ? 'page' : undefined}>{label}</Link>)}</nav>
      {section === 'overview' && <Overview wafer={w} />}{section === 'inputs' && <Inputs wafer={w} />}{section === 'history' && <History wafer={w} />}
      {section === 'explanation' && (w.prediction_history.length ? <ExplanationPanel wafer={w} refreshDetail={refresh} /> : <Empty>No persisted prediction to explain.</Empty>)}
      <div hidden={section !== 'measurements'}><Measurements wafer={w} refresh={refresh} /></div>
      {section === 'quality' && <QualityEvidence wafer={w} refresh={refresh} />}
      {!Object.hasOwn(sections, section) && <Empty>Unknown section. Choose an investigation section above.</Empty>}
    </>}
  </div>
}
export default function Investigation() {
  const { waferId = '' } = useParams()
  return <Detail key={waferId} id={waferId} />
}
