export function returnTo(state: unknown) {
  if (typeof state !== 'object' || state === null || !('returnTo' in state) || typeof state.returnTo !== 'string') return '/app'
  const path = state.returnTo
  if (!/^\/app(?:[/?#]|$)/.test(path) || path.includes('\\')) return '/app'
  const url = new URL(path, window.location.origin)
  return url.origin === window.location.origin && (url.pathname === '/app' || url.pathname.startsWith('/app/'))
    ? url.pathname + url.search + url.hash
    : '/app'
}
