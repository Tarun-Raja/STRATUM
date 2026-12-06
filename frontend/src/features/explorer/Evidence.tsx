import type { ReactNode } from 'react'
import { useState } from 'react'
import { Button } from '../../components/ui/controls'
import type { HistoryRecord } from './contracts'
import { timestampParts } from './format'

export function Facts({ entries }: { entries: [string, ReactNode][] }) {
  return <dl className="wafer-facts">{entries.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value ?? 'Unavailable'}</dd>
  </div>)}</dl>
}

export function Identifier({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('')
  return <span className="wafer-id"><code>{value}</code>
    <Button variant="quiet" aria-label={'Copy ' + value} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setFeedback('Copied') }
      catch { setFeedback('Select the identifier to copy it.') }
    }}>Copy</Button><small role="status">{feedback}</small></span>
}

export function Timestamp({ value, label }: { value: string | null; label: string }) {
  if (value == null) return 'Unavailable'
  const parts = timestampParts(value)
  if (!parts) return <code>{value}</code>
  return <details className="wafer-timestamp"><summary>
    <time dateTime={value}><span>{parts.date}</span>{' '}<span>{parts.clock}{parts.offset && ' ' + parts.offset}</span></time>
    <span className="sr-only">{' · ' + label + ' · exact timestamp'}</span>
  </summary><code>{value}</code></details>
}

export function Diagnostics({ warnings }: { warnings: HistoryRecord['warnings'] }) {
  return <details className="wafer-disclosure"><summary>Input warning diagnostics</summary>
    <p>Heuristic checks describe inputs. Recorded physical quality and calibrated uncertainty are separate.</p>
    {Array.isArray(warnings) ? <pre>{JSON.stringify(warnings, null, 2)}</pre> :
      <Facts entries={Object.entries(warnings).map(([key, value]) => [key.replaceAll('_', ' '),
        Array.isArray(value) && !value.length ? 'None recorded' : JSON.stringify(value)])} />}
  </details>
}
