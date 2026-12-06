import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Button, Input, Select } from '../../components/ui/controls'
import { DataTable, Empty, Failure, Loading, PageHeader } from '../../components/ui/data'
import { ApiError, workspaceApi } from '../../lib/api/client'
import { validationMessage } from './validation'
import { useAuth } from '../auth/useAuth'
import { useResource } from '../workspace/useResource'
import { waferPath } from './contracts'
import { Timestamp } from './Evidence'
import { headline } from './format'
import { useModelSchema } from '../metrology/useModelSchema'
import './explorer.css'

const filters = ['equipment', 'job_id', 'runstart_from', 'runstart_before'] as const
const sizes = [10, 25, 50, 100, 200]
const warningLabels = new Map([
  ['ELEVATED_MISSINGNESS', 'Elevated missingness'], ['EXTREME_SENSOR_VALUES', 'Extreme sensor values'],
  ['UNKNOWN_EQUIPMENT', 'Unknown equipment'], ['MISSING_EQUIPMENT', 'Missing equipment'],
])

function TimestampFilter({ name, value, label }: { name: string; value: string; label: string }) {
  // Native datetime-local controls in browsers support at most milliseconds.
  const precise = /\.\d{4,}/.test(value)
  return <label>{label}<Input name={name} type={precise ? 'text' : 'datetime-local'} step={precise ? undefined : 'any'} defaultValue={value} /></label>
}

export default function Registry() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [filtersOpen, setFiltersOpen] = useState(() => !window.matchMedia('(max-width: 600px)').matches)
  const { authorized } = useAuth()
  const query = new URLSearchParams({ limit: params.get('limit') ?? '25', offset: params.get('offset') ?? '0' })
  for (const key of filters) {
    const value = params.get(key)
    if (value) query.set(key, value)
  }
  const search = query.toString()
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    try { return await workspaceApi.wafers(token, signal, search) }
    catch (error) {
      if (error instanceof ApiError && error.code === 'validation_error') {
        throw new ApiError(error.status, error.code, validationMessage(error))
      }
      throw error
    }
  }), [authorized, search])
  const [state, refresh] = useResource(load)
  const [schema] = useModelSchema()
  const equipmentOptions = schema.kind === 'data' ? schema.data.fields.equipment.known_categories : []
  const page = state.kind === 'data' ? state.data : undefined

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next = new URLSearchParams({ limit: query.get('limit')!, offset: '0' })
    for (const key of filters) {
      let value = String(data.get(key) ?? '').trim()
      if (key.startsWith('runstart') && value.length === 16) value += ':00'
      if (value) next.set(key, value)
    }
    setParams(next)
  }
  function paginate(limit: number, offset: number) {
    query.set('limit', String(limit))
    query.set('offset', String(offset))
    setParams(query)
  }
  return <div className="wafer-view"><PageHeader title="Wafer Explorer" description="Browse persisted process observations and investigate their prediction and measurement records." />
    <details className="wafer-panel wafer-filters" open={filtersOpen} onToggle={event => setFiltersOpen(event.currentTarget.open)}>
      <summary>Registry filters{filters.some(key => query.has(key)) && ' · active'}</summary>
      <form key={location.key} className="wafer-stack" onSubmit={apply}>
      <div className="wafer-fields">
        <label>Equipment<Input name="equipment" list="registry-equipment" maxLength={255} defaultValue={query.get('equipment') ?? ''} placeholder="Type or choose an ID" /></label>
        <datalist id="registry-equipment">{equipmentOptions.map(value => <option key={value} value={value} />)}</datalist>
        <label>Ingestion job<Input name="job_id" defaultValue={query.get('job_id') ?? ''} placeholder="Job UUID" /></label>
        <TimestampFilter label="Processing start from" name="runstart_from" value={query.get('runstart_from') ?? ''} />
        <TimestampFilter label="Processing start before" name="runstart_before" value={query.get('runstart_before') ?? ''} />
      </div><p className="hint">Source timestamps have an unverified timezone. The range includes “from” and excludes “before”.</p>
      <div className="wafer-actions"><Button type="submit">Apply filters</Button><Button variant="secondary" onClick={() => setParams({})}>Reset filters</Button></div>
      </form>
    </details>
    <details className="wafer-lookup"><summary>Open a wafer by internal UUID</summary>
      <form className="wafer-actions" onSubmit={event => {
        event.preventDefault()
        const id = String(new FormData(event.currentTarget).get('uuid')).toLowerCase()
        navigate(waferPath(id), { state: { registryQuery: search } })
      }}><label>Internal wafer UUID<Input name="uuid" required pattern="[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" /></label><Button variant="secondary" type="submit">Open wafer</Button></form>
    </details>
    <section className="workspace-panel wafer-results"><header className="wafer-toolbar"><div><h2>Wafer registry</h2>
      <p className="hint">Latest persisted predictions · rounded dataset units. Input warnings are heuristic.</p><p className="wafer-scroll-hint">Scroll the table horizontally for all columns.</p></div>
      <label>Rows per page<Select value={query.get('limit')!} onChange={e => paginate(Number(e.target.value), 0)}>
        {Array.from(new Set([...sizes.map(String), query.get('limit')!])).map(size => <option key={size}>{size}</option>)}
      </Select></label></header>
      {state.kind === 'loading' && <Loading>Loading wafer records</Loading>}
      {state.kind === 'error' && <Failure onRetry={refresh}>{state.message}</Failure>}
      {page && <>{page.items.length ? <DataTable caption="Owned wafer observations" headings={['Wafer identity', 'Equipment / machine', 'Lot', 'Processing start', 'Mean thickness', 'Mean resistance', 'Model', 'Input warnings']}>
        {page.items.map(item => {
          const p = item.latest_prediction
          const warning = p?.warnings
          return <tr key={item.id}><th scope="row"><Link to={waferPath(item.id)} state={{ registryQuery: search }}>
            {item.source_wafer_id ?? 'Internal wafer'}<small title={item.id}>UUID {item.id.slice(0, 8)}…</small></Link></th>
            <td>{item.equipment ?? 'Unavailable'}<small>{item.machine ?? 'Machine unavailable'}</small></td><td>{item.lot ?? 'Unavailable'}</td>
            <td><Timestamp value={item.runstart} label="Processing start" /></td><td className="mono prediction-value" title={p?.predictions.mean_thickness.toString()}>{headline(p?.predictions.mean_thickness, 'mean_thickness')}</td>
            <td className="mono prediction-value" title={p?.predictions.mean_resistance.toString()}>{headline(p?.predictions.mean_resistance, 'mean_resistance')}</td><td>{p?.model_version ?? 'Unavailable'}</td>
            <td>{warning?.codes?.length ? <details className="wafer-warning">
              <summary>{warning.codes.map(code => warningLabels.get(code) ?? 'Other input warning').join(', ')}</summary>
              <ul>{warning.codes.map((code, index) => <li key={index}><code>{code}</code></li>)}</ul>
            </details> : warning?.has_warning === false ? 'None flagged' : warning?.has_warning ? 'Flagged' : 'Unavailable'}</td></tr>
        })}
      </DataTable> : <Empty>No wafer records on this page.</Empty>}
      <footer className="wafer-toolbar"><span aria-live="polite">{page.items.length ? (page.offset + 1) + '–' + (page.offset + page.items.length) + ' of ' : '0 shown of '}{page.total} wafers</span>
        <div className="wafer-actions"><Button variant="secondary" disabled={page.offset === 0} onClick={() => paginate(page.limit, Math.max(0, page.offset - page.limit))}>Previous</Button>
          <Button variant="secondary" disabled={page.offset + page.limit >= page.total} onClick={() => paginate(page.limit, page.offset + page.limit)}>Next</Button></div></footer></>}
    </section></div>
}
