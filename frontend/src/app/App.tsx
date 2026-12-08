import { lazy, Suspense, useLayoutEffect, useRef } from 'react'
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { Brand } from '../components/brand/Brand'
import { TooltipProvider, buttonClass } from '../components/ui/controls'
import { Loading, PageHeader } from '../components/ui/data'
import { AuthProvider } from '../features/auth/session'
import { useAuth } from '../features/auth/useAuth'
import { moduleRoutes } from '../features/workspace/navigation'
import { ThemeProvider } from './theme'

const Landing = lazy(() => import('../features/landing/Landing'))
const AuthPage = lazy(() => import('../features/auth/AuthPage'))
const Workspace = lazy(() => import('../features/workspace/Workspace'))
const Overview = lazy(() => import('../features/workspace/Overview'))
const Registry = lazy(() => import('../features/explorer/Registry'))
const Investigation = lazy(() => import('../features/explorer/Investigation'))
const Metrology = lazy(() => import('../features/metrology/Metrology'))
const Analytics = lazy(() => import('../features/analytics/Analytics'))
const Quality = lazy(() => import('../features/quality/Quality'))
const PendingModule = lazy(() => import('../features/workspace/ModulePages').then((module) => ({ default: module.PendingModule })))
const ResearchPage = lazy(() => import('../features/workspace/ModulePages').then((module) => ({ default: module.ResearchPage })))

function Protected() {
  const { user } = useAuth()
  const { pathname, search, hash } = useLocation()
  return user ? <Outlet /> : <Navigate to="/login" replace state={{ returnTo: pathname + search + hash }} />
}

function MissingPage() {
  return <main id="main" className="missing-page" tabIndex={-1}><Brand /><h1>Page unavailable</h1><Link className={buttonClass('secondary')} to="/">Return to homepage</Link></main>
}

function MissingWorkspacePage() {
  return <><PageHeader title="Workspace page unavailable" description="Choose an available workspace route." /><Link className={buttonClass('secondary')} to="/app">Back to Overview</Link></>
}

function NavigationEffect() {
  const { pathname, hash } = useLocation()
  const previous = useRef('')
  useLayoutEffect(() => {
    if (previous.current === pathname) return
    const shouldFocus = Boolean(previous.current)
    previous.current = pathname
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView()
    } else {
      window.scrollTo(0, 0)
    }
    if (shouldFocus) document.getElementById('main')?.focus({ preventScroll: true })
  }, [pathname, hash])
  return null
}

export default function App() {
  return (
    <ThemeProvider><TooltipProvider delayDuration={350}><AuthProvider>
      <Suspense fallback={<div className="route-loading"><Loading>Loading STRATUM</Loading></div>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<AuthPage key="login" />} />
          <Route path="/register" element={<AuthPage key="register" register />} />
          <Route element={<Protected />}>
            <Route path="/app" element={<Workspace />}>
              <Route index element={<Overview />} />
              <Route path="metrology" element={<Metrology />} />
              <Route path="models" element={<Analytics />} />
              <Route path="quality" element={<Quality />} />
              {moduleRoutes.map(({ name, path, summary, phase }) => <Route key={path} path={path} element={<PendingModule title={name} description={summary} phase={phase} />} />)}
              <Route path="wafers" element={<Registry />} />
              <Route path="wafers/:waferId" element={<Investigation />} />
              <Route path="research" element={<ResearchPage />} />
              <Route path="*" element={<MissingWorkspacePage />} />
            </Route>
          </Route>
          <Route path="*" element={<MissingPage />} />
        </Routes>
        <NavigationEffect />
      </Suspense>
    </AuthProvider></TooltipProvider></ThemeProvider>
  )
}
