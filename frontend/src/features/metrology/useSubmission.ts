import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../lib/api/client'

interface Attempt<T> {
  payload: T
  key: string
}

export function useSubmission<T, R>(send: (payload: T, key: string, signal: AbortSignal) => Promise<R>) {
  const active = useRef<AbortController | undefined>(undefined)
  const pending = useRef<Attempt<T> | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(false)
  const [error, setError] = useState<ApiError>()
  const [result, setResult] = useState<{ data: R; payload: T }>()

  useEffect(() => () => active.current?.abort(), [])

  async function run(payload?: T) {
    if (active.current || (pending.current && payload !== undefined)) return
    const attempt = pending.current ?? (payload === undefined ? undefined : { payload, key: crypto.randomUUID() })
    if (!attempt) return
    const controller = new AbortController()
    active.current = controller
    pending.current = attempt
    setBusy(true)
    setError(undefined)
    try {
      const data = await send(attempt.payload, attempt.key, controller.signal)
      if (!controller.signal.aborted) {
        setResult({ data, payload: attempt.payload })
        pending.current = undefined
        setRetry(false)
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        const issue = failure instanceof ApiError ? failure : new ApiError(0, 'unknown_error', 'The submission outcome is unavailable.')
        const uncertain = issue.status === 0 || issue.status >= 500 || issue.status < 300
        if (!uncertain) pending.current = undefined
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
    pending.current = undefined
    setRetry(false)
    setError(undefined)
  }

  return { busy, retry, error, result, run, abandon }
}
