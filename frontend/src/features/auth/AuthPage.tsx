import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ThemeSwitch } from '../../app/theme'
import { Brand } from '../../components/brand/Brand'
import { MaterialStudy } from '../../components/brand/MaterialStudy'
import { Button, Input } from '../../components/ui/controls'
import { ApiError, authApi } from '../../lib/api/client'
import { returnTo } from './routing'
import { useAuth } from './useAuth'

type Field = 'email' | 'password'
type Validation = Partial<Record<Field, string>>

function validate(email: string, password: string, minimum: number): Validation {
  const errors: Validation = {}
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.'
  const length = Array.from(password).length
  if (length < minimum || length > 128) {
    errors.password = minimum === 1 && !length ? 'Enter your password.' : `Use ${minimum} to 128 characters.`
  }
  return errors
}

function authMessage(error: unknown, registering: boolean) {
  if (!(error instanceof ApiError)) return 'The request could not be completed. Try again.'
  if (error.status === 429) return 'Too many attempts. Wait before trying again.'
  if (error.status === 401) return 'Sign-in failed. Check your email and password and try again.'
  if (error.code === 'email_conflict') return 'An account with this email already exists. Sign in to continue.'
  if (error.status === 422 && registering) return 'Check your email and use a password of 12 to 128 characters.'
  if (error.status === 422) return 'Check your email and password.'
  return error.message
}

export default function AuthPage({ register = false }: { register?: boolean }) {
  const { user, expired, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const destination = returnTo(location.state)
  const created = location.state?.created === true
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Validation>({})
  const [error, setError] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!retryAt) return
    const interval = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))
      setRemaining(seconds)
      if (!seconds) window.clearInterval(interval)
    }, 250)
    return () => window.clearInterval(interval)
  }, [retryAt])

  if (user) return <Navigate to={destination} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || Date.now() < retryAt) return
    const form = event.currentTarget
    const values = new FormData(form)
    const credentials = { email: String(values.get('email') ?? '').trim(), password: String(values.get('password') ?? '') }
    const errors = validate(credentials.email, credentials.password, register ? 12 : 1)
    setFields(errors)
    setError('')
    const first = errors.email ? 'email' : errors.password ? 'password' : null
    if (first) {
      const field = form.elements.namedItem(first)
      if (field instanceof HTMLElement) field.focus()
      return
    }

    setBusy(true)
    const request = new AbortController()
    pending.current = request
    try {
      if (register) {
        await authApi.register(credentials, request.signal)
        navigate('/login', { replace: true, state: { returnTo: destination, created: true } })
      } else {
        await signIn(credentials, request.signal)
        navigate(destination, { replace: true })
      }
    } catch (cause) {
      if (request.signal.aborted) return
      setError(authMessage(cause, register))
      if (cause instanceof ApiError && cause.status === 429 && cause.retryAfter) {
        setRetryAt(Date.now() + cause.retryAfter * 1000)
        setRemaining(cause.retryAfter)
      }
    } finally {
      pending.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }

  return (
    <div className="auth">
      <a className="skip-link" href="#main">Skip to form</a>
      <aside className="auth-art">
        <MaterialStudy />
        <p className="chapter-label"><span>STRATUM</span><span>Thin-film metrology</span></p>
        <p className="auth-art-title">Precision at<br /> every layer.</p>
        <span className="mono auth-art-caption">Layered wafer · conceptual illustration</span>
      </aside>
      <div className="auth-side">
        <header><Brand /><ThemeSwitch /></header>
        <main id="main" className="auth-main" tabIndex={-1}>
          <h1>{register ? 'Create an account' : 'Sign in to STRATUM'}</h1>
          <p>{register ? 'Set up your account for the local research workspace.' : 'Access your wafers and the virtual metrology workspace.'}</p>
          {!register && created && <p className="form-note" role="status">Account created. Sign in with your new credentials.</p>}
          {!register && expired && !created && <p className="form-note" role="status">Your session expired or is no longer valid. Sign in again.</p>}
          <form onSubmit={submit} noValidate aria-busy={busy}>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <Input type="email" id="email" name="email" autoComplete="username" required readOnly={busy} aria-invalid={!!fields.email} aria-describedby={fields.email ? 'email-error' : undefined} />
              {fields.email && <p id="email-error" className="field-error">{fields.email}</p>}
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="password-field">
                <Input type={visible ? 'text' : 'password'} id="password" name="password" autoComplete={register ? 'new-password' : 'current-password'} required readOnly={busy} aria-invalid={!!fields.password} aria-describedby={fields.password ? 'password-error' : register ? 'password-hint' : undefined} />
                <Button variant="icon" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</Button>
              </div>
              {fields.password ? <p id="password-error" className="field-error">{fields.password}</p> : register && <p id="password-hint" className="hint">Use 12 to 128 characters.</p>}
            </div>
            {error && <p className="form-error" role="alert">{error}{remaining > 0 && ' A retry will be available after the wait shown below.'}</p>}
            <Button type="submit" disabled={busy || remaining > 0}>
              {remaining > 0 ? `Try again in ${remaining}s` : busy ? (register ? 'Creating account…' : 'Signing in…') : (register ? 'Create account' : 'Sign in')}
            </Button>
          </form>
          <p className="auth-alternate">{register ? 'Already registered?' : 'New to STRATUM?'} <Link to={register ? '/login' : '/register'} state={{ returnTo: destination }}>{register ? 'Sign in' : 'Create an account'}</Link></p>
          <p className="hint">Refreshing or reopening the app requires you to sign in again.</p>
        </main>
      </div>
    </div>
  )
}
