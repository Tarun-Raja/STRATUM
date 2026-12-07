import { useState } from 'react'
import { DataTable, Empty } from '../../components/ui/data'
import type { Target } from '../../lib/api/contracts'
import { formatCount } from '../../lib/format'
import archive from './evidence-1.0.0.json'
import type { AnalyticsModel } from './model'
import { Bars, numberText } from './visuals'

export function Explainability({ model, target, exact }: { model: AnalyticsModel; target: Target; exact: boolean }) {
  const [limit, setLimit] = useState(5)
  const [share, setShare] = useState(true)
  const global = model.global_explainability
  const features = global?.top_features[target] ?? []
  if (!global || !features.length) return <Empty>Global attribution unavailable for this target.</Empty>
  const ranked = [...features].sort((a, b) => b.mean_absolute_contribution - a.mean_absolute_contribution)
  const shown = ranked.slice(0, limit)
  const agreement = archive.agreement
  return <section className="ma-block"><h2>Global TreeSHAP</h2>
    <p>{global.method} · {formatCount(global.sample_count)} observations · {global.population.replaceAll('_', ' ')} · bundle {model.model_version}</p>
    <p>Transformed contributions are summed within each raw input for each observation before taking absolute values and averaging. The ranking measures magnitude. Local signed contributions in Wafer Explorer explain direction for one prediction.</p>
    <div className="ma-controls"><div><label htmlFor="ma-limit">Features shown</label><select id="ma-limit" value={Math.min(limit, ranked.length)} onChange={e => setLimit(Number(e.target.value))}>
      {ranked.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></div>
      <div><label htmlFor="ma-scale">Importance scale</label><select id="ma-scale" value={share ? 'share' : 'absolute'} onChange={e => setShare(e.target.value === 'share')}>
        <option value="share">Normalized share</option><option value="absolute">Mean absolute contribution</option></select></div></div>
    <Bars title="Ranked raw-input features" unit={share ? 'Share of total mean absolute contribution across all raw inputs (%)' : 'Mean absolute contribution in target dataset units'} exact={exact} percent={share}
      rows={shown.map((r, i) => ({ label: r.feature, value: share ? r.relative_importance_percent : r.mean_absolute_contribution, emphasis: i === 0 }))} />
    <p>Importance describes fitted model behaviour. Establishing physical causation requires independent evidence.</p>
    {model.model_version === archive.version && <details><summary>Compare shared APC predictors across targets</summary>
      <p>Version {archive.version} research · Spearman ρ = {numberText(agreement.spearman_rank_correlation, exact)} across {agreement.shared_apc_features} shared APC inputs.
        {' '}{agreement.top10_overlap_count} features occur in both APC-only top tens. Equipment is excluded from the rank comparison.</p>
      <DataTable caption="Shared APC predictors and normalized shares from the loaded bundle" headings={['Raw input', 'Thickness share', 'Resistance share']}>
        {agreement.shared_top10_features.map(feature => <tr key={feature}><th scope="row">{feature}</th>
          {(['mean_thickness', 'mean_resistance'] as const).map(key => {
            const row = global.top_features[key]?.find(r => r.feature === feature)
            return <td key={key}>{row ? numberText(row.relative_importance_percent, exact, true) : 'Outside returned ranking'}</td>
          })}</tr>)}
      </DataTable></details>}
  </section>
}
