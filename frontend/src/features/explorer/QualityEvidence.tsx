import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Button, Input, Select } from '../../components/ui/controls'
import { Empty, Failure } from '../../components/ui/data'
import { ApiError, apiRequest } from '../../lib/api/client'
import type { User } from '../../lib/api/contracts'
import { useAuth } from '../auth/useAuth'
import { SubmissionFeedback } from '../metrology/SubmissionFeedback'
import { useSubmission } from '../metrology/useSubmission'
import type { Attempt } from '../metrology/useSubmission'
import { qualityFields } from '../quality/contracts'
import type { QualityField } from '../quality/contracts'
import type { QualityObservation, QualityPayload, WaferDetail } from './contracts'
import { Facts, Identifier, Timestamp } from './Evidence'
import { historicalReference, prepareProvenance } from './measurement'
import type { SourceType } from './measurement'
import { validationMessage } from './validation'

const sessionAttempts = new WeakMap<User, Map<string, Attempt<QualityPayload>>>()
const fields = Object.entries(qualityFields) as [QualityField, string][]
const sourceNames = { manual: 'Manual observation', infineon_alcu: 'Infineon AlCu historical observation' }

function observed<T extends string>(value: string, first: T, second: T) {
  if (value === '') return null
  if (value === first || value === second) return value as T
  throw new Error('Choose a supported recorded label.')
}

function prepareQuality(form: FormData, source: SourceType, storedId: string | null): QualityPayload {
  const read = (name: string) => String(form.get(name) ?? '')
  const labels = {
    quality_thickness: observed(read('quality_thickness'), 'good', 'bad'),
    quality_resistance: observed(read('quality_resistance'), 'good', 'bad'),
    quality_resistivity: observed(read('quality_resistivity'), 'good', 'bad'),
    quality_overall: observed(read('quality_overall'), 'good', 'bad'),
    stable_state: observed(read('stable_state'), 'stable', 'unstable'),
  }
  if (Object.values(labels).every(value => value === null)) throw new Error('Select at least one recorded quality or stability field.')
  const sourceId = read('sourceId')
  const reference = read('reference')
  if (sourceId && sourceId !== storedId) throw new Error('The source wafer identifier must match this wafer’s recorded identifier.')
  if (source === 'infineon_alcu' && !/^V[A-Z0-9]{9}$/.test(sourceId)) throw new Error('An original AlCu v2 source wafer identifier is required.')
  if (source === 'manual' && reference === historicalReference) throw new Error('Use historical provenance for the original AlCu source reference.')
  return { ...labels, provenance: prepareProvenance(source, reference, sourceId, read('time'), storedId, 'recorded observation') }
}

function evidenceEntries(observation: QualityPayload): [string, ReactNode][] {
  const provenance = observation.provenance
  return [
    ...fields.map(([field, label]): [string, ReactNode] => [label, observation[field]]),
    ['Recorded stability', observation.stable_state], ['Source type', sourceNames[provenance.source_type]],
    ['Source reference', provenance.source_reference], ['Source wafer ID', provenance.source_wafer_id],
    ['Observation timestamp', <Timestamp value={provenance.measured_at} label="Observation timestamp" />],
  ]
}

function Attachment({ wafer, refresh }: { wafer: WaferDetail; refresh: () => void }) {
  const { authorized, user } = useAuth()
  const [attempts] = useState(() => {
    const retained = sessionAttempts.get(user!) ?? new Map<string, Attempt<QualityPayload>>()
    sessionAttempts.set(user!, retained)
    return retained
  })
  const [review, setReview] = useState(() => attempts.get(wafer.id)?.payload)
  const [source, setSource] = useState<SourceType>('manual')
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const submission = useSubmission<QualityPayload, QualityObservation>(async (body, key, signal) => {
    const saved = await authorized(token => apiRequest<QualityObservation>(
      '/api/v1/wafers/' + encodeURIComponent(wafer.id) + '/quality-observation',
      { method: 'POST', token, body, idempotencyKey: key, signal }))
    if (saved.wafer_id !== wafer.id || !saved.id || !saved.job_id || !saved.received_at || !saved.provenance) {
      throw new ApiError(200, 'invalid_response', 'The quality attachment receipt could not be verified.')
    }
    return saved
  }, { attempts, id: wafer.id })
  useEffect(() => { if (review) heading.current?.focus() }, [review])
  useEffect(() => { if (submission.result) refresh() }, [submission.result, refresh])
  const historical = source === 'infineon_alcu'
  const historicalIdentity = /^V[A-Z0-9]{9}$/.test(wafer.source_wafer_id ?? '') &&
    wafer.source_record_key === 'source:' + JSON.stringify(['infineon-alcu', wafer.source_wafer_id])
  const conflict = submission.error?.status === 409

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      setReview(prepareQuality(new FormData(event.currentTarget), source, wafer.source_wafer_id))
      setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Review the observation entries.') }
  }
  function edit() {
    submission.abandon()
    setReview(undefined)
    requestAnimationFrame(() => reviewButton.current?.focus())
  }
  return <div className="wafer-stack">
    <h2>Attach recorded quality</h2>
    <p className="hint">Enter labels and stability from an independently observed source. Each field can be left unavailable. Physical measurements have a separate attachment.</p>
    <form hidden={Boolean(review)} onSubmit={preview} noValidate>
      <div className="wafer-stack">
        <div className="wafer-fields">{fields.map(([field, label]) => <label key={field}>{label}<Select name={field}>
          <option value="">Unavailable</option><option value="good">Good</option><option value="bad">Bad</option></Select></label>)}
          <label>Recorded stability<Select name="stable_state"><option value="">Unavailable</option><option value="stable">Stable</option><option value="unstable">Unstable</option></Select></label></div>
        <div className="wafer-fields">
          <label>Source type<Select value={source} onChange={event => setSource(event.target.value as SourceType)}>
            <option value="manual">{sourceNames.manual}</option>
            <option value="infineon_alcu" disabled={!historicalIdentity}>{sourceNames.infineon_alcu}</option>
          </Select></label>
          <label>Source reference<Input name="reference" required maxLength={128} key={source + '-reference'} defaultValue={historical ? historicalReference : ''} readOnly={historical} /></label>
          <label>Source wafer ID{historical ? '' : ' (optional)'}<Input name="sourceId" maxLength={128} key={source + '-wafer'} defaultValue={historical ? wafer.source_wafer_id ?? '' : ''} readOnly={historical} /></label>
          {!historical && <label>Observation timestamp (optional)<Input name="time" placeholder="YYYY-MM-DDTHH:mm:ss±HH:mm" /></label>}
        </div>
        <p className="hint">{historical ? 'Verify all supplied fields against the exact original AlCu v2 wafer row. This source supplies no observation timestamp.' :
          'Use a traceable source reference. Supply an observation timestamp only when the event time and timezone are known.'}</p>
        {error && <Failure>{error}</Failure>}
        <div><Button ref={reviewButton} type="submit">Review quality attachment</Button></div>
      </div>
    </form>
    {review && <section className="wafer-confirm wafer-stack">
      <h3 tabIndex={-1} ref={heading}>Confirm immutable quality observation</h3>
      <p>Each wafer has one permanent observation slot. A partial attachment closes the slot, including fields left unavailable.</p>
      <Facts entries={[['Destination wafer', wafer.id], ...evidenceEntries(review)]} />
      {!submission.retry && <div className="wafer-actions">
        <Button disabled={submission.busy || conflict || Boolean(submission.result)} onClick={() => void submission.run(review)}>Confirm and attach quality</Button>
        <Button variant="secondary" disabled={submission.busy || conflict || Boolean(submission.result)} onClick={edit}>Edit quality entries</Button>
      </div>}
      <SubmissionFeedback {...submission} run={() => submission.run()} abandon={edit}>
        {submission.error?.code === 'quality_conflict' && <p>Check the stored receipt. A quality observation already occupies this slot.</p>}
        {submission.error?.code === 'idempotency_conflict' && <p>The key belongs to a different request. Check the stored wafer before preparing a new attachment.</p>}
        {submission.error?.code === 'validation_error' && <p>{validationMessage(submission.error)}</p>}
        <div><Button variant="secondary" onClick={refresh}>Check stored wafer record</Button></div>
      </SubmissionFeedback>
    </section>}
  </div>
}

export function QualityEvidence({ wafer, refresh }: { wafer: WaferDetail; refresh: () => void }) {
  const saved = wafer.quality_observation
  return <section className="wafer-panel wafer-stack" aria-label="Quality evidence">
    {saved ? <>
      <h2>Recorded quality evidence</h2>
      <p className="hint">Immutable observation. Labels, stability and provenance are recorded as supplied.</p>
      <Facts entries={[...evidenceEntries(saved), ['Application receipt timestamp', <Timestamp value={saved.received_at} label="Application receipt timestamp" />]]} />
      <details className="wafer-disclosure"><summary>Quality receipt identifiers</summary>
        <Facts entries={[['Observation ID', <Identifier value={saved.id} />], ['Attachment job ID', <Identifier value={saved.job_id} />]]} />
      </details>
    </> : <><Empty>No canonical quality observation attached.</Empty><Attachment wafer={wafer} refresh={refresh} /></>}
  </section>
}
