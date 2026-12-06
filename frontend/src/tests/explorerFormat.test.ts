import { expect, it } from 'vitest'
import { ape, delta, exactNumber, headline, timestampParts } from '../features/explorer/format'

it('formats thickness and resistance headlines independently and preserves exact values', () => {
  expect(headline(152.00534057617188, 'mean_thickness')).toBe('152.005341')
  expect(headline(0.00288702012039721, 'mean_resistance')).toBe('0.002887020')
  expect(headline(1e-14, 'mean_resistance')).toBe('1.000e-14')
  expect(headline(null, 'mean_thickness')).toBe('Unavailable')
  expect(exactNumber(0.00288702012039721)).toBe('0.00288702012039721')
})

it('keeps signs and tiny nonzero terms visible and formats APE as a percentage', () => {
  expect(delta(0.19908121453804029, true)).toBe('+0.199081')
  expect(delta(-2.03276205771024e-6, true)).toBe('-2.033e-6')
  expect(delta(Number.MIN_VALUE, true)).toBe('+4.941e-324')
  expect(delta(0, true)).toBe('0')
  expect(ape(0.13079857483496027)).toBe('0.1308%')
  expect(ape(0)).toBe('0.0000%')
  expect(ape(1e-9)).toBe('1.000e-9%')
  expect(ape(null)).toBe('Unavailable')
})

it('preserves the source clock and explicitly supplied offsets without converting dates', () => {
  expect(timestampParts('2024-06-01T23:15:40.123456')).toEqual({ date: '2024-06-01', clock: '23:15:40', offset: undefined })
  expect(timestampParts('2024-06-01T23:15:40.123456+05:30')).toEqual({ date: '2024-06-01', clock: '23:15:40', offset: '+05:30' })
  expect(timestampParts('2024-06-01T23:15:40Z')?.offset).toBe('Z')
})
