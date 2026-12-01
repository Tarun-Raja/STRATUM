import { Link } from 'react-router'

export function BrandMark() {
  return <svg className="brand-mark" viewBox="0 0 40 36" fill="none" aria-hidden="true"><g stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round"><path d="m2 12 18-10 18 10-18 10z" /><path d="m2 18 18 10 18-10M2 24l18 10 18-10" /></g></svg>
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return <Link to="/" className="brand" aria-label="STRATUM home"><BrandMark />{!compact && <span>STRATUM</span>}</Link>
}
