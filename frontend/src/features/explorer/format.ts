import type { Target } from '../../lib/api/contracts'

function fixed(value: number, places: number) {
  const rounded = value.toFixed(places)
  if (value === 0) return (0).toFixed(places)
  return Number(rounded) === 0 ? value.toExponential(3) : rounded
}

export function headline(value: number | null | undefined, target: Target) {
  return value == null ? 'Unavailable' : fixed(value, target === 'mean_thickness' ? 6 : 9)
}

export function delta(value: number | null | undefined, signed = false) {
  if (value == null) return 'Unavailable'
  const magnitude = Math.abs(value)
  const formatted = magnitude && (magnitude < 0.0001 || magnitude >= 1e6)
    ? magnitude.toExponential(3)
    : String(Number(magnitude.toPrecision(6)))
  return (value < 0 ? '-' : signed && value > 0 ? '+' : '') + formatted
}

export function ape(value: number | null | undefined) {
  return value == null ? 'Unavailable' : fixed(value, 4) + '%'
}

export function exactNumber(value: number | null | undefined, suffix = '', signed = false) {
  return value == null ? 'Unavailable' : (signed && value > 0 ? '+' : '') + String(value) + suffix
}

export function timestampParts(value: string) {
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(value)
  return match ? { date: match[1], clock: match[2], offset: match[3] } : null
}
