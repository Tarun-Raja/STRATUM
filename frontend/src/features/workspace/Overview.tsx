import { useCallback } from 'react'
import { ArrowUpRight, Cpu, Database, Layers3, RefreshCw, Server } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/controls'
import { DataTable, Empty, Failure, Loading, PageHeader, Status } from '../../components/ui/data'
import { workspaceApi } from '../../lib/api/client'
import type { Target, WaferListItem } from '../../lib/api/contracts'
import { formatCount, formatPercent, formatRecordedAt } from '../../lib/format'
import { useAuth } from '../auth/useAuth'
import { useResource } from './useResource'
import { useWorkspace, WorkspaceColumns } from './Workspace'

const targets = [
  { key: 'mean_thickness', label: 'Mean thickness' },
  { key: 'mean_resistance', label: 'Mean resistance' },
] satisfies { key: Target; label: string }[]

function WaferRow({ item }: { item: WaferListItem }) {
  const properties = item.latest_prediction?.predictions
  return (
    <tr>
      <th scope="row">
        <Link to={`/app/wafers/${item.id}`}>{item.source_wafer_id ?? <span title={item.id}>Internal ID {item.id.slice(0, 8)}</span>}</Link>
      </th>
      <td className="mono">{item.equipment ?? 'Unavailable'}</td>
      <td className={properties ? 'mono prediction-value' : 'unavailable-value'}>{properties?.mean_thickness.toFixed(4) ?? 'Unavailable'}</td>
      <td className={properties ? 'mono prediction-value' : 'unavailable-value'}>{properties?.mean_resistance.toFixed(8) ?? 'Unavailable'}</td>
      <td><time dateTime={item.created_at}>{formatRecordedAt(item.created_at)}</time></td>
    </tr>
  )
}

function ReadinessPanel() {
  const { readiness, refreshReadiness } = useWorkspace()
  return (
    <section className="workspace-panel readiness-panel" aria-labelledby="readiness-title">
      <div className="panel-heading">
        <div><Server aria-hidden="true" /><h2 id="readiness-title">System readiness</h2></div>
        <Button variant="icon" aria-label="Refresh readiness" disabled={readiness.kind === 'loading'} onClick={refreshReadiness}><RefreshCw /></Button>
      </div>
      {readiness.kind === 'loading' && <Loading>Checking backend</Loading>}
      {readiness.kind === 'error' && <Failure>{readiness.message}</Failure>}
      {readiness.kind === 'data' && (
        <dl>
          <div><dt><Database aria-hidden="true" /> Database schema</dt><dd><Status tone={readiness.data.database ? 'success' : 'warning'}>{readiness.data.database ? 'Ready' : 'Unavailable'}</Status></dd></div>
          <div><dt><Cpu aria-hidden="true" /> Trusted model</dt><dd><Status tone={readiness.data.model ? 'success' : 'warning'}>{readiness.data.model ? 'Ready' : 'Unavailable'}</Status></dd></div>
        </dl>
      )}
      <p className="panel-note">Checks from the local STRATUM backend.</p>
    </section>
  )
}

export default function Overview() {
  const { authorized } = useAuth()
  const loadWafers = useCallback((signal: AbortSignal) => authorized((token) => workspaceApi.wafers(token, signal)), [authorized])
  const loadModel = useCallback((signal: AbortSignal) => authorized((token) => workspaceApi.model(token, signal)), [authorized])
  const [wafers, refreshWafers] = useResource(loadWafers)
  const [model, refreshModel] = useResource(loadModel)

  return (
    <>
      <PageHeader title="Overview" description="Review your wafer records, trusted model and local research environment." />
      <WorkspaceColumns inspector={<><ReadinessPanel /><section className="workspace-panel workflow-panel">
        <h2>Engineering workflows</h2>
        <Link to="/app/metrology"><span>Virtual Metrology<small>Available</small></span><ArrowUpRight aria-hidden="true" /></Link>
        <Link to="/app/wafers"><span>Wafer Explorer<small>Available</small></span><ArrowUpRight aria-hidden="true" /></Link>
        <Link to="/app/research"><span>Research documentation<small>Available</small></span><ArrowUpRight aria-hidden="true" /></Link>
      </section></>}>
        <dl className="workspace-stats">
          <div><dt><Layers3 aria-hidden="true" /> Your wafers</dt><dd>{wafers.kind === 'data' ? formatCount(wafers.data.total) : wafers.kind === 'loading' ? 'Loading…' : 'Unavailable'}</dd></div>
          <div><dt><Cpu aria-hidden="true" /> Loaded model</dt><dd>{model.kind === 'data' ? model.data.model_version : model.kind === 'loading' ? 'Loading…' : 'Unavailable'}</dd></div>
        </dl>
        <section className="workspace-panel recent-wafers" aria-labelledby="recent-title">
          <header className="panel-heading"><div><Layers3 aria-hidden="true" /><h2 id="recent-title">Recent wafers</h2></div></header>
          <p className="panel-note">Latest predictions in dataset units. Records ordered by ingestion time.
            {wafers.kind === 'data' && wafers.data.items.length > 0 && <span className="table-hint">Scroll the table to see all columns.</span>}
          </p>
          {wafers.kind === 'loading' && <Loading>Loading recent wafers</Loading>}
          {wafers.kind === 'error' && <Failure onRetry={refreshWafers}>{wafers.message}</Failure>}
          {wafers.kind === 'data' && (wafers.data.items.length ? <DataTable caption="Recent owned wafers" headings={['Wafer reference', 'Equipment', 'Pred. thickness', 'Pred. resistance', 'Ingested']}>
            {wafers.data.items.map((item) => <WaferRow key={item.id} item={item} />)}
          </DataTable> : <Empty>No wafer records in this account yet.</Empty>)}
        </section>
        <section className="workspace-panel model-summary" aria-labelledby="evaluation-title">
          <header className="panel-heading"><div><Cpu aria-hidden="true" /><h2 id="evaluation-title">Reserved-test evaluation</h2></div><Link to="/app/research">Research notes</Link></header>
          {model.kind === 'loading' && <Loading>Loading model evidence</Loading>}
          {model.kind === 'error' && <Failure onRetry={refreshModel}>{model.message}</Failure>}
          {model.kind === 'data' && (
            <>
              <p className="panel-note">{formatCount(model.data.final_evaluation.sample_count)} observations · chronological research test</p>
              <div className="workspace-evaluation">
                {targets.map(({ key, label }) => {
                  const { metrics, reference_baselines } = model.data.final_evaluation
                  return <div key={key}><h3>{label}</h3><p className="mono">{formatPercent(metrics[key].mape_percent, 6)} <span>MAPE</span></p><p>{formatPercent(reference_baselines[key].mae_improvement_percent, 4)} lower MAE than {reference_baselines[key].name}</p></div>
                })}
              </div>
            </>
          )}
        </section>
      </WorkspaceColumns>
    </>
  )
}
