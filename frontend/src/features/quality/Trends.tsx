import { ChartFrame, DataTable, Empty } from '../../components/ui/data'
import type { Target } from '../../lib/api/contracts'
import { targetNames } from '../explorer/contracts'
import type { QualityResponse, TrendBucket } from './contracts'
import { property } from './Sections'

type Series = { label: string; value: (bucket: TrendBucket) => number | null }

function BucketChart({ title, description, buckets, series, exact, pairedCount }: {
  title: string
  description: string
  buckets: TrendBucket[]
  series: Series[]
  exact: boolean
  pairedCount?: (bucket: TrendBucket) => number
}) {
  const max = Math.max(0, ...buckets.flatMap(bucket => series.map(line => line.value(bucket) ?? 0)))
  return <ChartFrame title={title} description={description}>
    <ul className="qm-legend">{series.map((line, index) =>
      <li key={line.label}><span className={index ? 'qm-secondary' : ''} aria-hidden="true" />{line.label}</li>)}</ul>
    {max > 0 && <>
      <p className="hint">Scale 0 to {property(max, exact)}. Focus the chart to scroll across returned buckets.</p>
      <div className="qm-chart-scroll" role="region" tabIndex={0} aria-label={title + ' chart, scrollable'}>
        <div className="qm-buckets">{buckets.map(bucket => <div className="qm-bucket" key={bucket.start}>
          <div className="qm-bars">{series.map((line, index) => {
            const value = line.value(bucket)
            const count = pairedCount ? ' · ' + pairedCount(bucket) + ' pairs' : ''
            const label = bucket.start.slice(0, 10) + ' · ' + line.label + ' · ' + property(value, exact) + count
            return <div className="qm-bar" key={line.label} role="img" aria-label={label} title={label}>
              {value !== null && <span className={index ? 'qm-secondary' : ''} style={{ height: value / max * 100 + '%' }} />}
            </div>
          })}</div>
          <time dateTime={bucket.start}>{bucket.start.slice(0, 10)}</time>
        </div>)}</div>
      </div>
    </>}
    {max === 0 && <p className="hint">No positive values to plot. Bucket values appear in the data table.</p>}
  </ChartFrame>
}

export function ManufacturingTrends({ trends, target, exact }: { trends: QualityResponse['trends']; target: Target; exact: boolean }) {
  const buckets = trends.buckets
  return <section className="qm-panel qm-stack" id="qm-trends">
    <h2>Manufacturing-time trends</h2>
    <p className="hint">Manufacturing runstart · {trends.interval} buckets on the source clock. Each bucket starts at the displayed date, inclusive. Only occupied buckets appear, with equal spacing between displayed buckets.</p>
    <p className="qm-note">Dated buckets shown {buckets.length} / {trends.eligible_bucket_count} · Older buckets omitted {trends.omitted_bucket_count} · Wafers in omitted buckets {trends.omitted_wafer_count} · Wafers with unavailable runstart {trends.unavailable_timestamp_count}</p>
    {buckets.length === 0 ? <Empty>No manufacturing-time buckets for this cohort.</Empty> : <>
      <BucketChart title="Wafer and prediction counts" description="Recorded wafers and selected predictions per returned bucket." buckets={buckets} exact={exact}
        series={[{ label: 'Recorded wafers', value: bucket => bucket.wafer_count }, { label: 'Selected predictions', value: bucket => bucket.selected_prediction_count }]} />
      <BucketChart title={targetNames[target] + ' · matched-pair means'} description="Predicted and measured means use the same wafers in each bucket. Blank bars indicate unavailable paired values." buckets={buckets} exact={exact}
        pairedCount={bucket => bucket[target].paired_metrics.paired_count}
        series={[{ label: 'Matched predicted mean', value: bucket => bucket[target].paired_predicted_mean },
          { label: 'Matched measured mean', value: bucket => bucket[target].paired_measured_mean }]} />
      <details className="qm-disclosure"><summary>View manufacturing trend data</summary>
        <p className="hint">Population means use each series’ available records. Matched means use only pairs, with one shared count. Values use original dataset units.</p>
        <DataTable caption="Manufacturing trend values by bucket" headings={['Bucket start', 'Wafers', 'Selected predictions', 'Predicted population count', 'Predicted population mean',
          'Measured population count', 'Measured population mean', 'Paired count', 'Matched predicted mean', 'Matched measured mean']}>
          {buckets.map(bucket => {
            const row = bucket[target]
            return <tr key={bucket.start}><th scope="row"><time dateTime={bucket.start}>{bucket.start.replace('T', ' ')}</time></th>
              <td>{bucket.wafer_count}</td><td>{bucket.selected_prediction_count}</td><td>{row.predicted_count}</td>
              <td>{property(row.predicted_mean, exact)}</td><td>{row.measured_count}</td><td>{property(row.measured_mean, exact)}</td>
              <td>{row.paired_metrics.paired_count}</td><td>{property(row.paired_predicted_mean, exact)}</td><td>{property(row.paired_measured_mean, exact)}</td></tr>
          })}
        </DataTable>
      </details>
    </>}
  </section>
}
