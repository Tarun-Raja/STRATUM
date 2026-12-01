import type { ReactNode } from 'react'
import { Button } from '../../components/ui/controls'
import { Failure, Loading } from '../../components/ui/data'
import type { ApiError } from '../../lib/api/client'

export function SubmissionFeedback({ busy, retry, error, run, abandon, children }: {
  busy: boolean
  retry: boolean
  error?: ApiError
  run: () => Promise<void>
  abandon: () => void
  children?: ReactNode
}) {
  if (busy) return <Loading>Waiting for the backend…</Loading>
  if (!error) return null
  return <>
    <Failure>{error.message}</Failure>
    {children}
    {retry && <div className="metrology-stack">
      <p>The submission may have been saved. Retrying uses the original inputs and key.</p>
      <div className="metrology-actions">
        <Button onClick={() => void run()}>Retry previous submission</Button>
        <Button variant="secondary" onClick={abandon}>Discard retry</Button>
      </div>
    </div>}
  </>
}
