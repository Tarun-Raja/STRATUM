const integer = new Intl.NumberFormat('en-US')
const receivedAt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const formatCount = (value: number) => integer.format(value)
export const formatPercent = (value: number, digits: number) => `${value.toFixed(digits)}%`
export const formatRecordedAt = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unavailable' : receivedAt.format(date)
}
