import { useId } from 'react'
import { delta, exactNumber } from '../explorer/format'
import { formatPercent } from '../../lib/format'

export function numberText(value: number, exact = false, percent = false, signed = false) {
  if (exact) return exactNumber(value, percent ? '%' : '', signed)
  if (percent) return formatPercent(value, 4)
  return delta(value, signed)
}

interface Bar {
  label: string
  detail?: string
  value: number
  emphasis?: boolean
}
export function Bars({ title, unit, rows, exact, percent = false }: {
  title: string; unit: string; rows: Bar[]; exact: boolean; percent?: boolean
}) {
  const id = useId()
  const max = Math.max(0, ...rows.map(row => row.value))
  return <figure className="ma-bars" aria-labelledby={id}>
    <figcaption id={id}>{title}</figcaption>
    <p className="ma-note">{unit}</p>
    <ol>{rows.map(row => <li key={row.label}>
      <div className="ma-bar-label"><span>{row.label}</span>{row.detail && <small>{row.detail}</small>}</div>
      <div className="ma-track" aria-hidden="true"><i className={row.emphasis ? 'accent' : ''} style={{ width: (max > 0 ? 100 * row.value / max : 0) + '%' }} /></div>
      <span className="ma-value">{numberText(row.value, exact, percent)}</span>
    </li>)}</ol>
    <div className="ma-axis" aria-hidden="true"><span>0</span><span>{numberText(max, false, percent)}</span></div>
  </figure>
}

export function Precision({ exact, change }: { exact: boolean; change: (v: boolean) => void }) {
  return <label className="ma-check"><input type="checkbox" checked={exact} onChange={e => change(e.target.checked)} /> Show exact values</label>
}
