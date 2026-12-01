import { formatCount, formatPercent } from '../../lib/format'
import { research } from './research'

export function DatasetLink() {
  return <a href={research.datasetUrl}>Infineon AlCu v2 dataset · Mević, Laber &amp; Krivić</a>
}

export function ResearchNumbers() {
  return (
    <>
      <dl className="research-counts">
        <div><dt>Dataset observations</dt><dd>{formatCount(research.observations)}</dd></div>
        <div><dt>Eligible development</dt><dd>{formatCount(research.development)}</dd></div>
        <div><dt>Reserved chronological test</dt><dd>{formatCount(research.reserved)}</dd></div>
      </dl>
      <p className="research-partition-note">{formatCount(research.purgedAtValidationBoundary)} observation was excluded at the original training–validation boundary.</p>
    </>
  )
}

export function ResearchMetrics({ digits = 6 }: { digits?: number }) {
  return (
    <div className="research-metrics">
      {research.targets.map(({ name, mape, improvement, baseline }) => (
        <article key={name}>
          <h3>{name}</h3>
          <p className="mape"><span>{formatPercent(mape, digits)}</span> MAPE</p>
          <p>{formatPercent(improvement, 4)} lower MAE than the prespecified {baseline} reference baseline.</p>
        </article>
      ))}
    </div>
  )
}

export function ResearchLimitations() {
  return (
    <p>Predictions use dataset units. Physical measurements remain necessary for wafer quality decisions. The dataset was examined during exploratory analysis, and external validation and operational input availability remain unverified.</p>
  )
}
