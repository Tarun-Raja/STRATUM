import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../lib/api/client'

export interface Attempt<T> {
  payload: T
  key: string
}

export function useSubmission<T, R>(
  send: (payload: T, key: string, signal: AbortSignal) => Promise<R>,
  retention?: { attempts: Map<string, Attempt<T>>; id: string },
) {
  const active = useRef<AbortController | undefined>(undefined)
  const previous = retention?.attempts.get(retention.id)
  const pending = useRef<Attempt<T> | undefined>(previous)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(Boolean(previous))
  const [error, setError] = useState<ApiError | undefined>(() => previous
    ? new ApiError(0, 'outcome_unknown', 'An earlier submission has no confirmed receipt in this session.')
    : undefined)
  const [result, setResult] = useState<{ data: R; payload: T }>()

  useEffect(() => () => active.current?.abort(), [])

  function remember(attempt?: Attempt<T>) {
    pending.current = attempt
    if (!retention) return
    if (attempt) retention.attempts.set(retention.id, attempt)
    else retention.attempts.delete(retention.id)
  }

  async function run(payload?: T) {
    if (active.current || (pending.current && payload !== undefined)) return
    const attempt = pending.current ?? (payload === undefined ? undefined : { payload, key: crypto.randomUUID() })
    if (!attempt) return
    const controller = new AbortController()
    active.current = controller
    remember(attempt)
    setBusy(true)
    setError(undefined)
    try {
      const data = await send(attempt.payload, attempt.key, controller.signal)
      if (!controller.signal.aborted) {
        setResult({ data, payload: attempt.payload })
        remember()
        setRetry(false)
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        const issue = failure instanceof ApiError ? failure : new ApiError(0, 'unknown_error', 'The submission outcome is unavailable.')
        const uncertain = issue.status === 0 || issue.status >= 500 || issue.status < 300
        if (!uncertain) remember()
        setRetry(uncertain)
        setError(issue)
      }
    } finally {
      active.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function abandon() {
    if (active.current) return
    remember()
    setRetry(false)
    setError(undefined)
  }

  return { busy, retry, error, result, run, abandon }
}
