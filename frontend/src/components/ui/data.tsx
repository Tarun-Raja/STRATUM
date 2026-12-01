import { useId } from 'react'
import type { ReactNode } from 'react'
import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react'
import { Button } from './controls'

export type LoadState<T> = { kind: 'loading' } | { kind: 'data'; data: T } | { kind: 'error'; message: string }

export function Loading({ children }: { children: ReactNode }) {
  return <div className="feedback" role="status"><LoaderCircle className="spinner" aria-hidden="true" /><span>{children}</span></div>
}

export function Failure({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return <div className="feedback feedback--error"><CircleAlert aria-hidden="true" /><div role="alert">{children}</div>{onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="feedback"><Inbox aria-hidden="true" /><span>{children}</span></div>
}

export function Status({ tone = 'neutral', children }: { tone?: 'neutral' | 'success' | 'warning' | 'error'; children: ReactNode }) {
  return <span className={`status status--${tone}`}>{children}</span>
}

export function PageHeader({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{actions}</header>
}

export function DataTable({ caption, headings, children }: { caption: string; headings: string[]; children: ReactNode }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table><caption className="sr-only">{caption}</caption><thead><tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{children}</tbody></table>
    </div>
  )
}

export function ChartFrame({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const id = useId()
  return <figure className="chart-frame" aria-labelledby={id}><figcaption><h3 id={id}>{title}</h3><p>{description}</p></figcaption>{children}</figure>
}
