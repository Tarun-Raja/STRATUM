import { Link } from 'react-router'
import { DataTable, Empty, Failure, Loading } from '../../components/ui/data'
import type { LoadState } from '../../components/ui/data'
import type { Target } from '../../lib/api/contracts'
import { targetNames, waferPath } from '../explorer/contracts'
import { Facts } from '../explorer/Evidence'
import { ape, delta, exactNumber } from '../explorer/format'
import { qualityFields, warningNames } from './contracts'
import type { OverviewResponse, Proportion, QualityField, QualityResponse } from './contracts'

export function share(value: Proportion) {
  return value.count.toLocaleString() + ' / ' + value.denominator.toLocaleString() +
    ' · ' + (value.proportion === null ? 'Unavailable' : ape(value.proportion * 100))
}

export function property(value: number | null, exact: boolean, signed = false) {
  return exact ? exactNumber(value, '', signed) : delta(value, signed)
}

const coverageFields = {
  selected_prediction: 'Selected prediction',
  measurement_record: 'Physical measurement record',
  any_pair: 'Paired prediction (either target)',
  quality_observation: 'Observed quality receipt',
  known_stability: 'Known recorded stability',
  any_warning: 'Flagged input warning',
} as const

export function Coverage({ data, overview, retry }: {
  data: QualityResponse
  overview: LoadState<OverviewResponse>
  retry: () => void
}) {
  const evidence = (Object.keys(coverageFields) as (keyof typeof coverageFields)[])
    .map(key => [coverageFields[key], data.coverage[key]] as const)
  return <section className="qm-panel qm-stack" id="qm-coverage" aria-labelledby="qm-coverage-title">
    <div className="qm-cohort"><div><h2 id="qm-coverage-title">Overview and coverage</h2>
      <p className="hint">Coverage describes available evidence in the applied cohort. The warning record measure uses selected predictions.</p></div>
      <dl><dt>Total recorded wafers</dt><dd>{data.cohort.wafer_count.toLocaleString()}</dd></dl></div>
    <dl className="qm-coverage">{[...evidence, ['Available warning record', data.warnings.available] as const].map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{share(value)}</dd>
        <div className="qm-rail" aria-hidden="true">{value.proportion !== null && <span style={{ width: value.proportion * 100 + '%' }} />}</div></div>
    )}</dl>
    <div className="qm-stack qm-inset"><h3>Ingestion-channel composition</h3>
      <p className="hint">Channels identify how wafers entered the workspace. Composition comes from a separate overview request with its own evidence snapshot.</p>
      {overview.kind === 'loading' && <Loading>Loading ingestion channels</Loading>}
      {overview.kind === 'error' && <Failure onRetry={retry}>Channel composition unavailable. {overview.message}</Failure>}
      {overview.kind === 'data' && <>
        <p className="hint">{overview.data.cohort.wafer_count.toLocaleString()} wafers in the channel snapshot. Uploads can include historical rows and other CSV submissions.</p>
        <Facts entries={Object.entries(overview.data.ingestion_sources).map(([channel, count]) => [channel, count])} />
      </>}
    </div>
  </section>
}

const labels = ['good', 'bad', 'unavailable'] as const
const stability = ['stable', 'unstable', 'unavailable'] as const
export function RecordedQuality({ data }: { data: QualityResponse }) {
  const s = data.recorded_stability
  return <section className="qm-panel qm-stack" id="qm-recorded">
    <h2>Recorded manufacturing quality</h2>
    <p className="hint">The four labels are recorded independently. Good and bad shares describe only wafers with a known label for that field.</p>
    <DataTable caption="Recorded quality labels and coverage" headings={['Quality field', 'Good / known', 'Bad / known', 'Unavailable count', 'Known / all wafers']}>
      {(Object.entries(qualityFields) as [QualityField, string][]).map(([key, name]) => {
        const row = data.recorded_quality[key]
        return <tr key={key}><th scope="row">{name}</th><td>{share(row.good_among_known)}</td><td>{share(row.bad_among_known)}</td>
          <td>{row.unavailable_count}</td><td>{share(row.known)}</td></tr>
      })}
    </DataTable>
    <h3>Recorded process stability</h3>
    <Facts entries={[['Stable / known', share(s.stable_among_known)], ['Unstable / known', share(s.unstable_among_known)],
      ['Unavailable count', s.unavailable_count], ['Known / all wafers', share(s.known)]]} />
    <DataTable caption="Overall quality by recorded stability" headings={['Overall quality', 'Stable', 'Unstable', 'Unavailable']}>
      {labels.map(label => <tr key={label}><th scope="row" className="qm-capitalize">{label}</th>{stability.map(state => {
        const cell = data.quality_stability.find(item => item.quality_overall === label && item.stable_state === state)
        return <td key={state}>{cell ? share(cell.wafers) : 'Unavailable'}</td>
      })}</tr>)}
    </DataTable>
    <p className="hint">Each cell uses all selected wafers. Stability and quality can disagree. This cross-tabulation describes recorded associations.</p>
  </section>
}

export function Performance({ data, target, exact }: { data: QualityResponse; target: Target; exact: boolean }) {
  const metrics = data.paired[target]
  const versions = data.model_versions
  const resolved = metrics.paired_model_version_count === versions.distinct_version_count && versions.omitted_version_count === 0
  const observed = [...new Set(data.investigation[target].items.map(item => item.model_version))]
  const contributing = resolved ? versions.versions.map(row => row.model_version) : observed
  return <section className="qm-panel qm-stack" id="qm-performance">
    <h2>Operational prediction performance</h2>
    <p className="hint">{targetNames[target]} · Matched latest predictions and physical measurements. Signed bias is predicted minus measured. Wafer Explorer’s signed residual is measured minus predicted.</p>
    <dl className="qm-metrics">
      {([['Paired count', metrics.paired_count], ['MAE', property(metrics.mae, exact)], ['RMSE', property(metrics.rmse, exact)],
        ['MAPE', exact ? exactNumber(metrics.mape_percent, '%') : ape(metrics.mape_percent)],
        ['Signed bias', property(metrics.bias, exact, true)]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {metrics.paired_count === 0 ? <Empty>No valid pairs for this target.</Empty> :
      <p className="hint">Paired coverage for this target is {share(target === 'mean_thickness' ? data.coverage.thickness_paired : data.coverage.resistance_paired)} wafers. Small, selectively measured samples can differ from the full cohort.</p>}
    <Facts entries={[['MAPE denominator', metrics.mape_count], ['MAPE excluded', metrics.mape_excluded_count],
      ['Distinct paired model versions', metrics.paired_model_version_count],
      ['Contributing versions' + (contributing.length < metrics.paired_model_version_count ? ' visible in investigation' : ''), contributing.join(', ') || 'Unavailable']]} />
    {metrics.mixed_versions && <p className="qm-note">Mixed model versions contributed to these pairs. The metrics combine their errors.</p>}
    {contributing.length < metrics.paired_model_version_count && <p className="hint">The paired summary reports the distinct count. Version IDs outside the returned references cannot be determined for this target.</p>}
    <details className="qm-disclosure"><summary>Selected prediction versions ({versions.distinct_version_count})</summary>
      <p className="hint">{versions.prediction_count} selected predictions. {versions.mixed_versions ? 'Mixed versions in the cohort.' : 'Per-version prediction counts for the cohort.'}</p>
      <Facts entries={versions.versions.map(row => [row.model_version, row.prediction_count])} />
      {versions.omitted_version_count > 0 && <p className="hint">{versions.omitted_version_count} versions and {versions.omitted_prediction_count} predictions omitted from this list.</p>}
    </details>
  </section>
}

export function Diagnostics({ warnings }: { warnings: QualityResponse['warnings'] }) {
  return <section className="qm-panel qm-stack" id="qm-diagnostics">
    <h2>Input diagnostics</h2>
    <p className="hint">Persisted heuristic warnings describe inference inputs. A wafer can carry several codes. Flagged, clear and code shares use only available warning records. Manufacturing defects require separate evidence.</p>
    <Facts entries={[['Available / selected predictions', share(warnings.available)], ['Unavailable / selected predictions', share(warnings.unavailable)],
      ['Flagged / available', share(warnings.any_warning)], ['Clear / available', share(warnings.no_warning)]]} />
    <DataTable caption="Warning codes among available warning records" headings={['Warning condition', 'Count / available records']}>
      {(Object.keys(warningNames) as (keyof typeof warningNames)[]).map(code =>
        <tr key={code}><th scope="row">{warningNames[code]}</th><td>{share(warnings.codes[code])}</td></tr>)}
      <tr><th scope="row">Other warning codes</th><td>{share(warnings.other_codes)}</td></tr>
    </DataTable>
  </section>
}

export function Investigation({ data, target, exact }: { data: QualityResponse['investigation']; target: Target; exact: boolean }) {
  const rows = data[target]
  return <section className="qm-panel qm-stack" id="qm-investigation">
    <h2>Highest absolute errors</h2>
    <p className="hint">{targetNames[target]} · Largest absolute error first, then ascending wafer UUID on ties. Signed error is predicted minus measured. This bounded list favors high errors.</p>
    <Facts entries={[['Eligible pairs', rows.eligible_count], ['References shown', rows.items.length], ['Omitted pairs', rows.omitted_count]]} />
    {rows.items.length === 0 ? <Empty>{rows.eligible_count ? 'Increase the investigation limit to see references.' : 'No eligible pairs to investigate.'}</Empty> :
      <DataTable caption="Highest absolute error wafer references" headings={['Source wafer', 'Equipment', 'Manufacturing runstart', 'Predicted', 'Measured', 'Signed error', 'Absolute error', 'Model', 'Input warnings', 'Quality evidence']}>
        {rows.items.map(item => <tr key={item.wafer_id}>
          <th scope="row"><Link to={waferPath(item.wafer_id)}>{item.source_wafer_id ?? item.wafer_id}</Link></th>
          <td>{item.equipment ?? 'Unavailable'}</td>
          <td>{item.runstart ? <time dateTime={item.runstart}>{item.runstart.replace('T', ' ')}</time> : 'Unavailable'}</td>
          <td>{property(item.predicted_value, exact)}</td><td>{property(item.measured_value, exact)}</td>
          <td>{property(item.signed_error, exact, true)}</td><td>{property(item.absolute_error, exact)}</td><td>{item.model_version}</td>
          <td>{item.has_warning === null ? 'Unavailable' : item.has_warning ?
            ['Flagged', ...(item.warning_codes ?? []).map(code => warningNames[code]), ...(item.has_other_warning_codes ? ['Other codes'] : [])].join(' · ') : 'Clear'}</td>
          <td>{item.quality_observation_id ? (item.quality_overall_available ? 'Receipt · overall known' : 'Receipt · overall unavailable') : 'Unavailable'}</td>
        </tr>)}
      </DataTable>}
  </section>
}
