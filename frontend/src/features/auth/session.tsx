import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, authApi } from '../../lib/api/client'
import type { Credentials, User } from '../../lib/api/contracts'

interface Session {
  token: string
  expiresAt: number
  user: User
}

interface AuthState {
  user: User | null
  expired: boolean
  signIn: (credentials: Credentials, signal: AbortSignal) => Promise<void>
  signOut: () => void
  authorized: <T>(request: (token: string) => Promise<T>) => Promise<T>
}

export const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const current = useRef<Session | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [expired, setExpired] = useState(false)

  const clear = useCallback((hasExpired: boolean) => {
    current.current = null
    setSession(null)
    setExpired(hasExpired)
  }, [])

  const signIn = useCallback(async (credentials: Credentials, signal: AbortSignal) => {
    const { access_token: token, expires_in, token_type } = await authApi.login(credentials, signal)
    if (typeof token !== 'string' || !token || token_type !== 'bearer' ||
        !Number.isFinite(expires_in) || expires_in <= 0) {
      throw new ApiError(200, 'invalid_response', 'The backend returned an invalid session.')
    }
    const expiresAt = Date.now() + expires_in * 1000
    const user = await authApi.me(token, signal)
    signal.throwIfAborted()
    if (Date.now() >= expiresAt) throw new ApiError(401, 'expired', 'This session has expired.')
    if (user.active !== true || typeof user.email !== 'string') {
      throw new ApiError(200, 'invalid_response', 'The backend returned an invalid user profile.')
    }
    const next = { token, expiresAt, user }
    current.current = next
    setSession(next)
    setExpired(false)
  }, [])

  const authorized = useCallback(async <T,>(request: (token: string) => Promise<T>) => {
    const active = current.current
    if (!active || Date.now() >= active.expiresAt) {
      if (active) clear(true)
      throw new ApiError(401, 'unauthorized', 'Sign in to continue.')
    }
    try {
      const result = await request(active.token)
      if (current.current !== active) throw new DOMException('Session ended', 'AbortError')
      if (Date.now() >= active.expiresAt) throw new ApiError(401, 'expired', 'This session has expired.')
      return result
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && current.current === active) clear(true)
      throw error
    }
  }, [clear])

  useEffect(() => {
    if (!session) return
    const check = () => {
      if (current.current === session && Date.now() >= session.expiresAt) clear(true)
    }
    const timer = window.setTimeout(check, Math.max(0, session.expiresAt - Date.now()))
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [clear, session])

  return (
    <AuthContext.Provider value={{ user: session?.user ?? null, expired, signIn, signOut: () => clear(false), authorized }}>
      {children}
    </AuthContext.Provider>
  )
}
