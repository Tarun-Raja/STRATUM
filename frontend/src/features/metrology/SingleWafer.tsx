import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { Button, Input } from '../../components/ui/controls'
import { Empty, Failure, Loading, Status } from '../../components/ui/data'
import { ApiError, apiRequest } from '../../lib/api/client'
import { useAuth } from '../auth/useAuth'
import { useResource } from '../workspace/useResource'
import type { ModelSchema, SingleResult, Warnings } from './contracts'
import { groupFor, importInputs, parseSensor, prepareInputs } from './inputs'
import type { Editor, SensorInputs } from './inputs'
import { FilePicker } from './FilePicker'
import { SubmissionFeedback } from './SubmissionFeedback'
import { useSubmission } from './useSubmission'

export function WarningDetails({ warnings }: { warnings: Warnings }) {
  return <div className="metrology-stack">
    <div><Status tone={warnings.has_warning ? 'warning' : 'neutral'}>{warnings.has_warning ? 'Input warnings' : 'No input warnings'}</Status></div>
    {warnings.codes.length > 0 && <ul className="mono metrology-codes">{warnings.codes.map(code => <li key={code}>{code}</li>)}</ul>}
    <dl className="metrology-details">
      <dt>Missing APC inputs</dt><dd>{warnings.missing_apc_inputs}</dd>
      <dt>Extreme inputs</dt><dd>{warnings.extreme_apc_inputs}</dd>
      <dt>Constant-feature deviations</dt><dd>{warnings.constant_feature_deviations}</dd>
      <dt>Previously unobserved features</dt><dd>{warnings.previously_unobserved_features}</dd>
    </dl>
    <p>Input warnings are heuristic. Individual prediction uncertainty is uncalibrated.</p>
  </div>
}

function SingleEditor({ schema }: { schema: ModelSchema }) {
  const { authorized } = useAuth()
  const [editor, setEditor] = useState<Editor>({})
  const [equipment, setEquipment] = useState('')
  const [search, setSearch] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [example, setExample] = useState<{ name: string; editor: Editor; equipment: string }>()
  const [importError, setImportError] = useState('')
  const [importing, setImporting] = useState(false)
  const submission = useSubmission<SensorInputs, SingleResult>((inputs, key, signal) =>
    authorized(token => apiRequest('/api/v1/predictions', { method: 'POST', token, body: { inputs }, idempotencyKey: key, signal })))
  const query = search.trim().toLowerCase()
  const groups = new Map<string, string[]>()
  let populated = 0
  let missing = 0
  for (const name of schema.apc_features) {
    const group = groupFor(name)
    const value = parseSensor(editor[name] ?? '')
    if (value === null) missing++
    else if (value !== undefined) populated++
    if (!name.toLowerCase().includes(query) && !group.toLowerCase().includes(query)) continue
    const names = groups.get(group) ?? []
    names.push(name)
    groups.set(group, names)
  }
  const current = prepareInputs(schema, editor, equipment)
  const stale = submission.result && (current.errors.length > 0 ||
    JSON.stringify(current.inputs) !== JSON.stringify(submission.result.payload))
  const saved = submission.result?.data
  const row = saved?.records[0]
  const locked = submission.busy || importing
  const edited = example && (equipment !== example.equipment ||
    schema.apc_features.some(name => (editor[name] ?? '') !== example.editor[name]))

  async function loadExample(file?: File) {
    if (!file || locked) return
    setImporting(true)
    setImportError('')
    try {
      const imported = importInputs(schema, await file.text())
      setEditor(imported.editor)
      setEquipment(imported.equipment)
      setSearch('')
      setErrors([])
      setExample({ ...imported, name: file.name })
    } catch (error) {
      setImportError(error instanceof SyntaxError ? 'The selected file contains invalid JSON.' :
        error instanceof Error ? error.message : 'The example could not be read.')
    } finally { setImporting(false) }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || submission.retry) return
    setErrors(current.errors)
    if (!current.errors.length) void submission.run(current.inputs)
  }

  function reset() {
    setEditor({})
    setEquipment('')
    setSearch('')
    setErrors([])
    setExample(undefined)
    setImportError('')
  }

  return <div className="metrology-grid">
    <form className="workspace-panel metrology-panel metrology-stack" onSubmit={submit}>
      <h2>Parameter editor</h2>
      <p>Blank APC fields are sent as missing. Enter finite decimal or scientific notation. Groups organize parameter names for navigation.</p>
      <fieldset disabled={locked} className="metrology-stack">
        <FilePicker kind="JSON" accept=".json,application/json" disabled={locked} fileName={example?.name}
          help={<>
            <p>Load local example inputs. The historical development fixture is <code>ml/artifacts/inference_fixture.json</code>.</p>
            {example && <p>Replacing the file loads a new set of parameters. Removing the file keeps the current parameters. Use Reset inputs to clear them.</p>}
          </>}
          status={<Status tone="success">{edited ? 'Imported · inputs edited' : 'Imported'}</Status>}
          onSelect={files => void loadExample(files[0])}
          onRemove={() => { setExample(undefined); setImportError('') }} />
        {importing && <Loading>Reading example</Loading>}
        {importError && <Failure>{importError}{example && ' The previous file and current parameters are retained.'}</Failure>}
        <div className="field">
          <label htmlFor="metrology-equipment">Equipment</label>
          <Input id="metrology-equipment" value={equipment} list="metrology-equipment-options" onChange={event => setEquipment(event.target.value)} placeholder="Missing if blank" />
          <datalist id="metrology-equipment-options">{schema.fields.equipment.known_categories.map(value => <option key={value} value={value} />)}</datalist>
          <p>Choose a known identifier, enter another identifier to receive the backend warning, or leave blank.</p>
        </div>
        <div className="field">
          <label htmlFor="metrology-search">Find APC parameters</label>
          <Input id="metrology-search" type="search" value={search} placeholder="Name or category" onChange={event => setSearch(event.target.value)} />
        </div>
        <p className="mono" aria-live="polite">{populated} populated · {missing} missing{populated + missing < schema.apc_features.length && ` · ${schema.apc_features.length - populated - missing} invalid`}</p>
        {groups.size === 0 && <Empty>No matching parameters</Empty>}
        {[...groups].map(([group, names]) => <details key={group + Boolean(query)} open={query ? true : undefined} className="metrology-group">
          <summary>{group} <span className="mono">{names.length}</span></summary>
          <div className="metrology-fields">{names.map(name => <div className="field" key={name}>
            <label className="mono" htmlFor={'apc-' + name}>{name}</label>
            <Input id={'apc-' + name} value={editor[name] ?? ''} placeholder="Missing" autoComplete="off"
              aria-invalid={parseSensor(editor[name] ?? '') === undefined}
              onChange={event => setEditor({ ...editor, [name]: event.target.value })} />
          </div>)}</div>
        </details>)}
        <div className="metrology-actions">
          <Button type="submit" disabled={submission.retry}>Run prediction</Button>
          <Button variant="secondary" onClick={reset}>Reset inputs</Button>
        </div>
      </fieldset>
      {errors.length > 0 && <Failure><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></Failure>}
      <SubmissionFeedback {...submission} />
      {saved && <a className="metrology-result-link" href="#metrology-prediction-results">View saved prediction</a>}
    </form>
    <aside id="metrology-prediction-results" tabIndex={-1} className="workspace-panel metrology-panel metrology-stack" aria-label="Prediction results">
      <h2>Prediction results</h2>
      {saved && row ? <>
        <div role="status"><Status tone="success">Prediction saved</Status></div>
        {stale && <p role="status">Inputs have changed. These results belong to the previous submission.</p>}
        <dl className="metrology-properties">
          <dt>Mean thickness · dataset units</dt><dd>{row.predictions.mean_thickness}</dd>
          <dt>Mean resistance · dataset units</dt><dd>{row.predictions.mean_resistance}</dd>
        </dl>
        <dl className="metrology-details">
          <dt>Model version</dt><dd>{saved.model_version}</dd>
          <dt>Equipment</dt><dd>{row.equipment ?? 'Missing'}</dd>
          <dt>Wafer ID</dt><dd>{saved.wafer_id}</dd>
          <dt>Prediction ID</dt><dd>{saved.prediction_id}</dd>
          <dt>Job ID</dt><dd>{saved.job_id}</dd>
        </dl>
        <WarningDetails warnings={row.warnings} />
        <p>{saved.interpretation}</p>
      </> : <Empty>Submit APC inputs to see the saved prediction.</Empty>}
    </aside>
  </div>
}

export function SingleWafer() {
  const { authorized } = useAuth()
  const load = useCallback((signal: AbortSignal) => authorized(async token => {
    const schema = await apiRequest<ModelSchema>('/api/v1/models/schema', { token, signal })
    if (!Array.isArray(schema.apc_features) || !schema.apc_features.length ||
        !schema.apc_features.every(name => typeof name === 'string') ||
        !Array.isArray(schema.fields?.equipment?.known_categories)) {
      throw new ApiError(200, 'invalid_response', 'The backend returned an invalid model schema.')
    }
    return schema
  }), [authorized])
  const [schema, refresh] = useResource(load)
  if (schema.kind === 'loading') return <Loading>Loading model input schema</Loading>
  if (schema.kind === 'error') return <Failure onRetry={refresh}>{schema.message}</Failure>
  return <SingleEditor schema={schema.data} />
}
