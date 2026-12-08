import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button, Input, Select } from '../../components/ui/controls'
import { Empty, Failure, Loading, PageHeader } from '../../components/ui/data'
import { ApiError } from '../../lib/api/client'
import type { Target } from '../../lib/api/contracts'
import { useAuth } from '../auth/useAuth'
import { targets, targetNames } from '../explorer/contracts'
import { useResource } from '../workspace/useResource'
import { channels, filterError, filterKeys, filterQuery, filterValue, intervals, loadComposition, loadQuality } from './filters'
import { Coverage, Diagnostics, Investigation, Performance, RecordedQuality } from './Sections'
import { ManufacturingTrends } from './Trends'
import './quality.css'

const sections = [
  ['coverage', 'Coverage'], ['recorded', 'Quality & stability'], ['performance', 'Paired errors'],
  ['trends', 'Trends'], ['diagnostics', 'Input warnings'], ['investigation', 'Investigation'],
]

function FilterForm({ params, apply, reset }: {
  params: URLSearchParams
  apply: (query: URLSearchParams) => void
  reset: () => void
}) {
  const [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const candidate = new URLSearchParams()
    filterKeys.forEach(key => {
      const value = fields.get(key)
      if (typeof value === 'string' && (value !== '' || key === 'trend_limit' || key === 'investigation_limit')) candidate.set(key, value)
    })
    try {
      const validated = filterQuery(candidate)
      setError('')
      apply(new URLSearchParams(validated.quality))
    } catch (failure) { setError(filterError(failure)) }
  }
  return <form ref={form} className="qm-panel qm-stack" onSubmit={submit} noValidate aria-label="Cohort filters">
    <div><h2>Cohort filters</h2><p className="hint">Use exact, case-sensitive identifiers from Wafer Explorer. Model version refers to each wafer’s latest persisted prediction. Apply filters to update the results.</p></div>
    <div className="qm-fields">
      <label>Equipment<Input name="equipment" defaultValue={filterValue(params, 'equipment')} /></label>
      <label>Model version<Input name="model_version" defaultValue={filterValue(params, 'model_version')} /></label>
      <label>Ingestion channel<Select name="ingestion_source" defaultValue={filterValue(params, 'ingestion_source')}>
        <option value="">All channels</option>{channels.map(channel => <option key={channel} value={channel}>{channel}</option>)}</Select></label>
      <label>Runstart from (inclusive)<Input name="runstart_from" placeholder="YYYY-MM-DDTHH:mm:ss" defaultValue={filterValue(params, 'runstart_from')} aria-describedby="qm-clock" /></label>
      <label>Runstart before (exclusive)<Input name="runstart_before" placeholder="YYYY-MM-DDTHH:mm:ss" defaultValue={filterValue(params, 'runstart_before')} aria-describedby="qm-clock" /></label>
      <label>Trend grouping<Select name="trend_interval" defaultValue={filterValue(params, 'trend_interval')}>
        {intervals.map(interval => <option key={interval} value={interval}>{interval}</option>)}</Select></label>
      <label>Trend bucket limit<Input name="trend_limit" type="number" min={1} max={60} defaultValue={filterValue(params, 'trend_limit')} required /></label>
      <label>Investigation limit per target<Input name="investigation_limit" type="number" min={0} max={50} defaultValue={filterValue(params, 'investigation_limit')} required /></label>
    </div>
    <p className="hint" id="qm-clock">Manufacturing source clock. Enter a date and time without a timezone. Either bound excludes undated wafers.</p>
    {error && <Failure>{error}</Failure>}
    <div className="qm-actions"><Button type="submit">Apply filters</Button>
      <Button variant="secondary" onClick={() => { form.current?.reset(); setError(''); reset() }}>Reset filters</Button></div>
  </form>
}

function WorkspaceEvidence({ query, target, exact }: {
  query: ReturnType<typeof filterQuery>
  target: Target
  exact: boolean
}) {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    try { return await loadQuality(query.quality, token, signal) }
    catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        throw new ApiError(422, error.code, 'The server rejected the selected filters. ' + error.message)
      }
      if (error instanceof ApiError && error.code === 'database_unavailable') {
        throw new ApiError(503, error.code, 'The analytics database is unavailable. Retry when the connection is restored.')
      }
      throw error
    }
  }), [authorized, query.quality])
  const composition = useCallback((signal: AbortSignal) =>
    authorized(token => loadComposition(query.cohort, token, signal)), [authorized, query.cohort])
  const [quality, reloadQuality] = useResource(load)
  const [overview, reloadOverview] = useResource(composition)
  function refresh() { reloadQuality(); reloadOverview() }
  return <>
    <div className="qm-toolbar">
      <nav className="qm-nav" aria-label="Quality monitoring sections">
        {quality.kind === 'data' && sections.map(([id, label]) => <a key={id} href={'#qm-' + id}>{label}</a>)}
      </nav>
      <Button variant="secondary" onClick={refresh}>Refresh evidence</Button>
    </div>
    {quality.kind === 'loading' && <Loading>Loading quality evidence</Loading>}
    {quality.kind === 'error' && <Failure onRetry={refresh}>{quality.message}</Failure>}
    {quality.kind === 'data' && <>
      {quality.data.cohort.wafer_count === 0 && <Empty>No recorded wafers match these filters.</Empty>}
      <Coverage data={quality.data} overview={overview} retry={reloadOverview} />
      <RecordedQuality data={quality.data} />
      <Performance data={quality.data} target={target} exact={exact} />
      <ManufacturingTrends trends={quality.data.trends} target={target} exact={exact} />
      <Diagnostics warnings={quality.data.warnings} />
      <Investigation data={quality.data.investigation} target={target} exact={exact} />
    </>}
  </>
}

export default function Quality() {
  const [params, setParams] = useSearchParams()
  const [exact, setExact] = useState(false)
  const target = params.get('target') === 'mean_resistance' ? 'mean_resistance' : 'mean_thickness'
  const currentFilters = new URLSearchParams(params)
  currentFilters.delete('target')
  let query: ReturnType<typeof filterQuery> | undefined
  let error: string | undefined
  try { query = filterQuery(currentFilters) } catch (failure) { error = filterError(failure) }
  function apply(next: URLSearchParams, selection = target) {
    if (selection === 'mean_resistance') next.set('target', selection)
    setParams(next)
  }
  return <div className="qm-view">
    <PageHeader title="Quality Monitoring" description="Review recorded manufacturing evidence and paired prediction errors across your workspace." />
    <p className="qm-context hint">These descriptive statistics cover the selected workspace records. Selective attachment limits interpretation. Property values use original dataset units with unverified physical units. <Link to="/app/models">Frozen research evaluation</Link></p>
    <FilterForm key={currentFilters.toString()} params={currentFilters} apply={apply} reset={() => apply(new URLSearchParams())} />
    <div className="qm-target qm-actions">
      <label>Target<Select value={target} onChange={event => apply(new URLSearchParams(currentFilters), event.target.value as Target)}>
        {targets.map(value => <option key={value} value={value}>{targetNames[value]}</option>)}</Select></label>
      <label className="qm-check"><input type="checkbox" checked={exact} onChange={event => setExact(event.target.checked)} /> Show exact values</label>
    </div>
    {error && <Failure>{error}</Failure>}
    {query && <WorkspaceEvidence query={query} target={target} exact={exact} />}
  </div>
}
