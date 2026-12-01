import { useEffect, useReducer, useState } from 'react'
import type { LoadState } from '../../components/ui/data'
import { ApiError } from '../../lib/api/client'

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0)
  const [result, setResult] = useState<{ load: typeof load; revision: number; state: LoadState<T> }>()
  useEffect(() => {
    const request = new AbortController()
    void load(request.signal).then(
      (data) => {
        if (!request.signal.aborted) setResult({ load, revision, state: { kind: 'data', data } })
      },
      (error: unknown) => {
        if (!request.signal.aborted) {
          const message = error instanceof ApiError ? error.message : 'The data could not be loaded.'
          setResult({ load, revision, state: { kind: 'error', message } })
        }
      },
    )
    return () => request.abort()
  }, [load, revision])
  const state: LoadState<T> = result?.load === load && result.revision === revision ? result.state : { kind: 'loading' }
  return [state, refresh] as const
}
