import { useRef, useState } from 'react'
import { Button, Select } from '../../components/ui/controls'
import { DataTable, Empty, Failure, Loading, Status } from '../../components/ui/data'
import { ApiError, apiRequest } from '../../lib/api/client'
import { useAuth } from '../auth/useAuth'
import type { BatchResult, JobView, CsvIssue } from './contracts'
import { WarningDetails } from './SingleWafer'
import { FilePicker } from './FilePicker'
import { SubmissionFeedback } from './SubmissionFeedback'
import { useSubmission } from './useSubmission'
import { Link } from 'react-router'
import { waferPath } from '../explorer/contracts'

type Format = 'prediction' | 'historical'
interface Upload { file: File; format: Format }

function issuesFrom(details: unknown): { errors: CsvIssue[]; truncated: boolean } {
  if (!details || typeof details !== 'object' || !('errors' in details) || !Array.isArray(details.errors)) {
    return { errors: [], truncated: false }
  }
  const errors: CsvIssue[] = details.errors.slice(0, 50).filter(issue => issue &&
    typeof issue.message === 'string' && typeof issue.code === 'string' &&
    (issue.row === null || Number.isInteger(issue.row)) &&
    (issue.column === null || typeof issue.column === 'string'))
  return { errors, truncated: ('truncated' in details && details.truncated === true) || details.errors.length > 50 }
}

function Diagnostics({ details }: { details: unknown }) {
  const { errors, truncated } = issuesFrom(details)
  if (!errors.length && !truncated) return null
  return <div className="metrology-stack">
    <DataTable caption="CSV validation issues" headings={['Data row', 'Column', 'Issue']}>
      {errors.map(({ row, column, code, message }, index) => <tr key={index}>
        <td>{row ?? 'File/header'}</td><td className="mono">{column ?? '—'}</td>
        <td>{message} <span className="mono">({code})</span></td>
      </tr>)}
    </DataTable>
    {truncated && <p>Additional issues were omitted by the server.</p>}
  </div>
}

function Results({ result }: { result: BatchResult }) {
  const { authorized } = useAuth()
  const [job, setJob] = useState<JobView>()
  const [jobError, setJobError] = useState('')
  const [loading, setLoading] = useState(false)
  const [page, setPage] = useState(0)
  const size = 25
  const totalPages = Math.max(1, Math.ceil(result.records.length / size))

  async function checkJob() {
    if (loading) return
    setLoading(true)
    setJobError('')
    try {
      setJob(await authorized(token => apiRequest<JobView>('/api/v1/jobs/' + encodeURIComponent(result.job_id), { token })))
    } catch (error) {
      setJobError(error instanceof ApiError ? error.message : 'Job details could not be loaded.')
    } finally { setLoading(false) }
  }

  return <>
    <div className="metrology-actions" role="status"><Status tone="success">Batch saved</Status>
      <span>{result.succeeded_count} succeeded · {result.failed_count} failed · {result.record_count} records</span></div>
    <dl className="metrology-details">
      <dt>Job ID</dt><dd>{result.job_id}</dd>
      <dt>Model version</dt><dd>{result.model_version}</dd>
    </dl>
    <div className="metrology-actions">
      <Button variant="secondary" disabled={loading} onClick={() => void checkJob()}>{job ? 'Refresh job details' : 'Get job details'}</Button>
      {loading && <Loading>Loading job details</Loading>}
    </div>
    {jobError && <Failure>{jobError}</Failure>}
    {job && <div className="metrology-stack">
      <p role="status">Persisted job {job.status} · {job.source_type} · {job.record_count} records · {job.succeeded_count} succeeded · {job.failed_count} failed</p>
      <Diagnostics details={job.error_summary} />
    </div>}
    <DataTable caption="Saved predictions in CSV order" headings={['Data row', 'Equipment', 'Mean thickness (dataset units)', 'Mean resistance (dataset units)', 'Warnings', 'Saved identifiers']}>
      {result.records.slice(page * size, (page + 1) * size).map(row => <tr key={row.prediction_id}>
        <th scope="row">{row.source_row}</th><td>{row.equipment ?? 'Missing'}</td>
        <td className="mono prediction-value">{row.predictions.mean_thickness}</td>
        <td className="mono prediction-value">{row.predictions.mean_resistance}</td>
        <td><details><summary>{row.warnings.codes.length ? row.warnings.codes.length + ' warning codes' : 'Diagnostics'}</summary>
          <WarningDetails warnings={row.warnings} /></details></td>
        <td><details><summary>View IDs</summary><dl className="metrology-details">
          <dt>Wafer ID</dt><dd><Link className="underline" to={waferPath(row.wafer_id)}>{row.wafer_id}</Link></dd><dt>Prediction ID</dt><dd>{row.prediction_id}</dd>
        </dl></details></td>
      </tr>)}
    </DataTable>
    <p className="metrology-table-note">Scroll the results table to view warnings and saved identifiers.</p>
    {totalPages > 1 && <div className="metrology-actions">
      <Button variant="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous rows</Button>
      <span role="status">Page {page + 1} of {totalPages}</span>
      <Button variant="secondary" disabled={page + 1 === totalPages} onClick={() => setPage(page + 1)}>Next rows</Button>
    </div>}
    <p>{result.interpretation}</p>
  </>
}

export function BatchCsv() {
  const { authorized } = useAuth()
  const [file, setFile] = useState<File>()
  const [format, setFormat] = useState<Format>('prediction')
  const [selectionError, setSelectionError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const downloadActive = useRef(false)
  const submission = useSubmission<Upload, BatchResult>(({ file, format }, key, signal) => {
    const body = new FormData()
    body.append('file', file)
    return authorized(token => apiRequest('/api/v1/ingestion?format=' + format, {
      method: 'POST', body, idempotencyKey: key, token, signal, timeoutMs: 120_000,
    }))
  })

  function selectFile(files: FileList | null) {
    if (submission.busy || !files?.length) return
    const candidate = files[0]!
    if (files.length !== 1 || !/\.csv$/i.test(candidate.name) || candidate.size === 0) {
      setFile(undefined)
      setSelectionError('Select one nonempty .csv file.')
      return
    }
    setSelectionError('')
    setFile(candidate)
  }

  async function download() {
    if (downloadActive.current) return
    downloadActive.current = true
    setDownloading(true)
    setDownloadError('')
    try {
      const csv = await authorized(token => apiRequest<Blob>('/api/v1/models/template', { token, download: 'csv' }))
      const url = URL.createObjectURL(csv)
      const link = document.createElement('a')
      link.href = url
      link.download = 'stratum-inputs.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setDownloadError(error instanceof ApiError ? error.message : 'The CSV template could not be downloaded.')
    } finally {
      downloadActive.current = false
      setDownloading(false)
    }
  }

  const saved = submission.result
  return <div className="metrology-stack">
    <form className="workspace-panel metrology-panel metrology-stack" onSubmit={event => {
      event.preventDefault()
      if (file && !submission.retry) void submission.run({ file, format })
    }}>
      <h2>Upload CSV</h2>
      <div className="field">
        <label htmlFor="batch-format">CSV format</label>
        <Select id="batch-format" value={format} disabled={submission.busy}
          onChange={event => setFormat(event.target.value === 'historical' ? 'historical' : 'prediction')}>
          <option value="prediction">Prediction format</option><option value="historical">Historical AlCu format</option>
        </Select>
      </div>
      <p>{format === 'prediction'
        ? 'Start with the header template. Include all APC columns and equipment. Use blanks for missing values and supply at least one APC value per row.'
        : 'Keep the original apc_spc_AlCu_inputs_outputs title and header row. Recorded targets and quality columns are ignored. Use source wafer identities that are new to this account.'}</p>
      <p>Use UTF-8 and commas or semicolons. Server-configured limits default to 10 MiB and 2,000 records.</p>
      <div className="metrology-actions"><Button variant="secondary" disabled={downloading} onClick={() => void download()}>
        {downloading ? 'Downloading template…' : 'Download CSV template'}</Button></div>
      {downloadError && <Failure>{downloadError}</Failure>}
      <FilePicker kind="CSV" accept=".csv,text/csv" disabled={submission.busy} drop fileName={file?.name}
        help={<p>Choose a CSV or drop it here.</p>}
        status={file && <Status>{file.size.toLocaleString()} bytes selected</Status>}
        onSelect={selectFile} onRemove={() => { setFile(undefined); setSelectionError('') }} />
      {selectionError && <Failure>{selectionError}</Failure>}
      <div className="metrology-actions"><Button type="submit" disabled={!file || submission.busy || submission.retry}>Upload and predict</Button></div>
      <SubmissionFeedback {...submission}><Diagnostics details={submission.error?.details} /></SubmissionFeedback>
    </form>
    <section className="workspace-panel metrology-panel metrology-stack" aria-label="Batch results">
      <h2>Batch results</h2>
      {saved ? <>
        <p className="metrology-filename">Saved submission · {saved.payload.file.name} · {saved.payload.format} format</p>
        <Results key={saved.data.job_id} result={saved.data} />
      </> : <Empty>Upload a CSV to see the saved job and predictions.</Empty>}
    </section>
  </div>
}
