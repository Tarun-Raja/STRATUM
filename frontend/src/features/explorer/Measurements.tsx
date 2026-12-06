import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button, Input, Select } from '../../components/ui/controls'
import { DataTable, Empty, Failure } from '../../components/ui/data'
import { ApiError, apiRequest } from '../../lib/api/client'
import { useAuth } from '../auth/useAuth'
import { useSubmission } from '../metrology/useSubmission'
import type { Attempt } from '../metrology/useSubmission'
import type { User } from '../../lib/api/contracts'
import { SubmissionFeedback } from '../metrology/SubmissionFeedback'
import { Facts, Identifier, Timestamp } from './Evidence'
import { ape, delta, exactNumber, headline } from './format'
import { historicalReference, prepareMeasurement } from './measurement'
import { validationMessage } from './validation'
import type { MeasurementPayload, SourceType } from './measurement'
import { targets, targetNames } from './contracts'
import type { Json, WaferDetail } from './contracts'

// A new sign-in creates a new profile object. Pending receipts never cross sessions.
const sessionAttempts = new WeakMap<User, Map<string, Attempt<MeasurementPayload>>>()

function Attachment({ wafer, refresh }: { wafer: WaferDetail; refresh: () => void }) {
  const { authorized, user } = useAuth()
  const [attempts] = useState(() => {
    let retained = sessionAttempts.get(user!)
    if (!retained) {
      retained = new Map()
      sessionAttempts.set(user!, retained)
    }
    return retained
  })
  const [source, setSource] = useState<SourceType>('manual')
  const [review, setReview] = useState<MeasurementPayload | undefined>(() => attempts.get(wafer.id)?.payload)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (review) reviewHeading.current?.focus() }, [review])
  const [error, setError] = useState('')
  const submission = useSubmission<MeasurementPayload, { id: string; wafer_id: string }>(async (body, key, signal) => {
    const saved = await authorized(token => apiRequest<{ id: string; wafer_id: string }>('/api/v1/wafers/' + encodeURIComponent(wafer.id) + '/measurement',
      { method: 'POST', token, body, idempotencyKey: key, signal }))
    if (saved.wafer_id !== wafer.id || !saved.id) throw new ApiError(200, 'invalid_response', 'The attachment receipt could not be verified.')
    return saved
  }, { attempts, id: wafer.id })
  useEffect(() => { if (submission.result) refresh() }, [submission.result, refresh])
  const historical = source === 'infineon_alcu'
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '')
    try {
      const payload = prepareMeasurement(field('thickness'), field('resistance'), source, field('reference'), field('sourceId'), field('time'), wafer.source_wafer_id)
      setReview(payload)
      setError('')
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Review the measurement entries.') }
  }
  return <div className="wafer-stack"><h2>Attach physical measurement</h2>
    <p className="hint">Enter observed means in original dataset units. Provenance is supplied by the caller. Historical CSV ingestion leaves measurements unattached.</p>
    <form hidden={Boolean(review)} onSubmit={preview}><div className="wafer-stack">
      <div className="wafer-fields"><label>Measured mean thickness<Input name="thickness" placeholder="Observed value" inputMode="decimal" /></label>
        <label>Measured mean resistance<Input name="resistance" placeholder="Observed value" inputMode="decimal" /></label></div>
      <p className="hint">At least one finite positive value is required. Leave an unobserved target blank.</p>
      <div className="wafer-fields"><label>Source type<Select value={source} onChange={e => setSource(e.target.value as SourceType)}>
        <option value="manual">Manual observation</option><option value="infineon_alcu" disabled={!wafer.source_wafer_id}>Infineon AlCu historical observation</option></Select></label>
        <label>Source reference<Input name="reference" key={source + '-ref'} readOnly={historical} defaultValue={historical ? historicalReference : ''} maxLength={128} /></label>
        <label>Source wafer ID{!historical && ' (optional)'}<Input name="sourceId" key={source + '-id'} readOnly={historical} defaultValue={historical ? wafer.source_wafer_id ?? '' : ''} maxLength={128} /></label>
        <label>Measurement time (optional)<Input name="time" placeholder="YYYY-MM-DDTHH:mm:ss±HH:mm" /></label></div>
      <p className="hint">{historical ? 'Verify the exact wafer ID and both means against the unique original CSV row.' :
        'Use a traceable instrument or observation record ID as the reference. Supply the source wafer ID when known.'} Enter the event time only when its timezone is known.</p>
      {error && <Failure>{error}</Failure>}<div><Button type="submit">Review attachment</Button></div>
    </div></form>
    {review && <section className="wafer-confirm wafer-stack"><h3 ref={reviewHeading} tabIndex={-1}>Confirm immutable observation</h3>
      <p>Only one measurement observation can be attached to this wafer. It is permanent. A target left blank cannot be added later.</p>
      <Facts entries={[['Destination wafer', wafer.id], ['Measured mean thickness', review.measured_mean_thickness], ['Measured mean resistance', review.measured_mean_resistance],
        ['Source type', review.provenance.source_type], ['Source reference', review.provenance.source_reference], ['Source wafer ID', review.provenance.source_wafer_id],
        ['Measurement time', review.provenance.measured_at]]} />
      {!submission.retry && <div className="wafer-actions"><Button disabled={submission.busy || submission.error?.code === 'measurement_conflict'} onClick={() => void submission.run(review)}>Confirm and attach</Button>
        <Button variant="secondary" disabled={submission.busy} onClick={() => { setReview(undefined); submission.abandon() }}>Edit entries</Button></div>}
      <SubmissionFeedback {...submission} run={() => submission.run()} abandon={() => { submission.abandon(); setReview(undefined) }} />
      {submission.error && <><p className="hint">Backend response · {submission.error.code}</p>
        {submission.error.details && submission.error.code === 'validation_error' ? <p>{validationMessage(submission.error)}</p> : null}
        <Button variant="secondary" disabled={submission.busy} onClick={refresh}>Check stored wafer record</Button></>}
    </section>}</div>
}

const provenanceFields = { source_type: 'Source type', source_reference: 'Source reference', source_wafer_id: 'Source wafer ID', measured_at: 'Measurement event time' }
function provenanceEntries(provenance: Record<string, Json>): [string, string | null][] {
  const keys = new Set([...Object.keys(provenanceFields), ...Object.keys(provenance)])
  const labels: Record<string, string> = provenanceFields
  return [...keys].map(key => {
    const value = provenance[key]
    const label = Object.hasOwn(labels, key) ? labels[key]! : key
    return [label, value == null || typeof value === 'string' ? value ?? null : JSON.stringify(value)]
  })
}

export function Measurements({ wafer, refresh }: { wafer: WaferDetail; refresh: () => void }) {
  const [exact, setExact] = useState(false)
  return <section className="wafer-panel wafer-stack">{wafer.measurements.length === 0 ? <>
    <Empty>No physical measurement attached.</Empty><Attachment wafer={wafer} refresh={refresh} /></> :
    wafer.measurements.map(m => {
      const c = wafer.measurement_comparisons.find(pair => pair.measurement_id === m.id && pair.wafer_id === wafer.id)
      return <article className="wafer-stack" key={m.id}><h2>Physical measurement</h2>
        <div className="wafer-summary measured"><Facts entries={targets.map(t => ['Measured ' + targetNames[t].toLowerCase(), exact ? exactNumber(m[t]) : headline(m[t], t)])} /></div>
        <p className="hint">Stored observation · original dataset units · immutable</p>
        <h3>Comparison with latest persisted prediction</h3>
        <label className="wafer-precision"><input type="checkbox" checked={exact} onChange={event => setExact(event.target.checked)} /> Show exact measurement and comparison values</label>
        {!exact && <p className="hint">Values are rounded for display.</p>}
        <p className="wafer-scroll-hint">Scroll the comparison horizontally for all columns on narrow screens.</p>
        <div className="wafer-comparison">
        <DataTable caption="Physical measurement comparison in dataset units" headings={['Target', 'Predicted', 'Measured', 'Signed residual', 'Absolute error', 'Individual APE']}>
          {targets.map(t => {
            const pair = c?.[t]
            const predicted = pair?.predicted_value ?? wafer.prediction_history[0]?.predictions[t]
            const measured = pair?.measured_value ?? m[t]
            return <tr key={t}><th scope="row">{targetNames[t]}</th>
              <td>{exact ? exactNumber(predicted) : headline(predicted, t)}</td>
              <td>{exact ? exactNumber(measured) : headline(measured, t)}</td>
              <td>{exact ? exactNumber(pair?.signed_residual, '', true) : delta(pair?.signed_residual, true)}</td>
              <td>{exact ? exactNumber(pair?.absolute_error) : delta(pair?.absolute_error)}</td>
              <td>{exact ? exactNumber(pair?.absolute_percentage_error, '%') : ape(pair?.absolute_percentage_error)}</td></tr>
          })}
        </DataTable></div>
        <p className="hint">Signed residual equals measured minus predicted. Research aggregate bias averages predicted minus measured. Individual absolute percentage error (APE) uses the measured value as denominator. MAPE averages absolute percentage errors across observations.</p>
        <Facts entries={[['Associated prediction', c?.prediction_id && <Identifier value={c.prediction_id} />], ['Model version', c?.model_version],
          ['Measurement ID', <Identifier value={m.id} />], ['Measurement job', <Identifier value={m.job_id} />]]} />
        <h3>Observation provenance</h3><p className="hint">Recorded as supplied by the caller, without independent source authentication.</p>
        <Facts entries={[...provenanceEntries(m.provenance).map(([label, value]): [string, React.ReactNode] =>
          label === 'Measurement event time' ? [label, <Timestamp value={value} label={label} />] : [label, value]),
          ['Application receipt time', <Timestamp value={m.received_at} label="Application receipt time" />]]} />
      </article>
    })}
  </section>
}
