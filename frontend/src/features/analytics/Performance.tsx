import { DataTable, Empty } from '../../components/ui/data'
import { formatCount } from '../../lib/format'
import type { Target } from '../../lib/api/contracts'
import archive from './evidence-1.0.0.json'
import type { AnalyticsModel, Metrics } from './model'
import { Bars, numberText } from './visuals'

const metrics: { key: keyof Metrics; name: string; meaning: string }[] = [
  { key: 'mae', name: 'MAE', meaning: 'Mean absolute error. Primary selection and reference metric.' },
  { key: 'rmse', name: 'RMSE', meaning: 'Root mean squared error. Weights larger misses more heavily.' },
  { key: 'mape_percent', name: 'MAPE', meaning: 'Mean absolute percentage error. Supplementary relative error.' },
  { key: 'r2', name: 'R²', meaning: 'Fraction of test target variation explained relative to its mean.' },
  { key: 'bias', name: 'Signed bias', meaning: 'Mean prediction minus observation. Positive indicates overprediction.' },
]

function PairedInterval({ target, exact }: { target: Target; exact: boolean }) {
  const ci = archive.targets[target].paired
  const low = Math.floor(Math.min(0, ci.lower) / 10) * 10
  const high = Math.ceil(Math.max(0, ci.upper) / 10) * 10
  const pos = (v: number) => 100 * (v - low) / (high - low) + '%'
  return <figure className="ma-interval">
    <figcaption>Paired MAE improvement</figcaption>
    <p>Version {archive.version} research · {ci.level * 100}% {ci.method} interval against {ci.reference}</p>
    <div className="ma-ci-track" aria-hidden="true">
      <span style={{ left: pos(ci.lower), width: 100 * (ci.upper - ci.lower) / (high - low) + '%' }} />
      <i style={{ left: pos(ci.point) }} />
    </div>
    <div className="ma-scale" aria-hidden="true"><span>{low}%</span><span>{high}%</span></div>
    <dl className="ma-ci-values">{[['Lower bound', ci.lower], ['Point estimate', ci.point], ['Upper bound', ci.upper]].map(([name, value]) =>
      <div key={name}><dt>{name}</dt><dd>{numberText(Number(value), exact, true)}</dd></div>)}</dl>
    <p>{formatCount(ci.repetitions)} paired resamples of {ci.clusters} {ci.unit}s preserve model and reference errors together within each sampled lot.</p>
  </figure>
}

export function Performance({ model, target, exact }: { model: AnalyticsModel; target: Target; exact: boolean }) {
  const evaluation = model.final_evaluation
  const m = evaluation.metrics[target]
  const ref = evaluation.reference_baselines[target]
  const name = model.target_configurations[target].name
  const matched = model.model_version === archive.version
  const supplement = matched ? archive.targets[target].baselines.filter(r => r.name !== ref.name) : []
  const boot = evaluation.bootstrap
  const intervals = boot?.intervals.filter(row => row.target === target && row.model === name) ?? []
  return <>
    <section className="ma-block"><h2>Final-test performance</h2>
      <p>Reserved chronological test · {formatCount(evaluation.sample_count)} observations · {name} · loaded bundle {model.model_version}</p>
      <dl className="ma-metrics">{metrics.map(({ key, name, meaning }) => <div key={key}><dt>{name}</dt>
        <dd>{numberText(m[key], exact, key === 'mape_percent', key === 'bias')}</dd><dd>{meaning}</dd></div>)}</dl>
    </section>
    <section className="ma-block"><h2>Reference comparison</h2>
      <p>The prespecified {ref.name} reference gives an absolute MAE reduction of <strong>{numberText(ref.mae - m.mae, exact)}</strong> dataset units
        {' '}({numberText(ref.mae_improvement_percent, exact, true)}). Lower MAE is better.</p>
      <Bars title="Mean absolute error by predictor" unit="Dataset units · same target and test observations" exact={exact}
        rows={[{ label: name, detail: 'Final model', value: m.mae, emphasis: true },
          { label: ref.name, detail: 'Prespecified reference', value: ref.mae },
          ...supplement.map(r => ({ label: r.name, detail: 'Supplementary · v' + archive.version, value: r.mae }))]} />
      {supplement.length > 0 && <details><summary>MAE reductions against supplementary baselines</summary>
        <DataTable caption="Supplementary comparisons on the reserved test" headings={['Reference', 'Absolute reduction', 'Percentage reduction']}>
          {supplement.map(r => <tr key={r.name}><th scope="row">{r.name}</th><td>{numberText(r.mae - m.mae, exact)}</td>
            <td>{numberText(100 * (r.mae - m.mae) / r.mae, exact, true)}</td></tr>)}</DataTable></details>}
    </section>
    <section className="ma-block"><h2>Bootstrap uncertainty</h2>
      <p>These intervals describe aggregate performance conditional on the fitted models. Lot resampling captures within-lot clustering. Other temporal and manufacturing dependencies can persist. Individual wafer uncertainty remains uncalibrated.</p>
      {matched && <PairedInterval target={target} exact={exact} />}
      {boot && intervals.length ? <details><summary>Aggregate metric intervals from the loaded bundle</summary>
        <p>{boot.confidence_level * 100}% {boot.method} intervals · {formatCount(boot.repetitions)} resamples by {boot.primary_cluster} · {name}</p>
        <DataTable caption="Aggregate bootstrap intervals" headings={['Metric', 'Point', 'Lower', 'Upper', 'Valid resamples', 'Clusters']}>
          {intervals.map(r => <tr key={r.metric}><th scope="row">{r.metric}</th>
            {[r.point_estimate, r.lower, r.upper].map((v, i) => <td key={i}>{numberText(v, exact, r.metric === 'MAPE (%)', r.metric === 'Bias')}</td>)}
            <td>{formatCount(r.valid_replicates)}</td><td>{r.clusters}</td></tr>)}
        </DataTable></details> : <Empty>Aggregate metric intervals unavailable for this target.</Empty>}
    </section>
  </>
}
