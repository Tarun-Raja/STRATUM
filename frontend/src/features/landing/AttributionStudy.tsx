import { useState } from 'react'
import { research } from './research'

// Native TreeSHAP terms for the verified V612558718 development example.
const examples = [
  { label: 'Thickness', base: 152.19647216796875, first: -1.2564557790756226, total: -1.3984446378981374, prediction: research.example.predictedThickness, digits: 4 },
  { label: 'Resistance', base: .0028978352255316967, first: .000025716383345690846, total: .000011003479001444205, prediction: research.example.predictedResistance, digits: 9 },
]

export function AttributionStudy() {
  const [selected, setSelected] = useState(0)
  const sample = examples[selected]!
  const { base, first, total, prediction, digits } = sample
  const cumulative = [base, base + first, base + total]
  const low = Math.min(...cumulative)
  const range = Math.max(...cumulative) - low
  const position = (v: number) => 4 + 92 * (v - low) / range
  return <figure className="attribution-diagram">
    <figcaption><strong>Local TreeSHAP</strong><span>Development wafer {research.example.sourceWafer} · dataset units</span></figcaption>
    <div className="target-picker" role="group" aria-label="Attribution target">{examples.map(({ label }, i) =>
      <button key={label} type="button" aria-pressed={selected === i} onClick={() => setSelected(i)}>{label}</button>)}</div>
    <div aria-live="polite">
      <div className="attribution-end"><span>Model baseline</span><strong>{base.toFixed(digits)}</strong></div>
      {[first, total - first].map((term, i) => {
        const from = position(cumulative[i]!)
        const to = position(cumulative[i + 1]!)
        return <div className="attribution-row" key={i}><span>{i === 0 ? 'T_DEP1_PROCESS' : 'All remaining features'}</span><span>{term > 0 ? '+' : '−'}{Math.abs(term).toFixed(digits)}</span>
          <div className="attribution-axis" aria-hidden="true"><i className={'attribution-line ' + (term < 0 ? 'negative' : 'positive')} style={{ left: Math.min(from, to) + '%', width: Math.abs(to - from) + '%' }} /></div>
        </div>
      })}
      <div className="attribution-end"><span>Fitted prediction</span><strong>{prediction.toFixed(digits)}</strong></div>
      <p>Terms reconstruct {(base + total).toFixed(digits)} within the verified numerical tolerance. Each target uses its own scale.</p>
    </div>
  </figure>
}
