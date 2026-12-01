import { useState } from 'react'
import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ChevronDown, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, UserRound, X } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useOutletContext } from 'react-router'
import { ThemeSwitch } from '../../app/theme'
import { Brand } from '../../components/brand/Brand'
import { Button, Dropdown, MenuItem, MenuLabel, Tooltip } from '../../components/ui/controls'
import { Status } from '../../components/ui/data'
import type { LoadState } from '../../components/ui/data'
import { fetchReadiness } from '../../lib/api/client'
import type { Readiness } from '../../lib/api/contracts'
import { useAuth } from '../auth/useAuth'
import { navigation } from './navigation'
import { useResource } from './useResource'

interface WorkspaceContext {
  readiness: LoadState<Readiness>
  refreshReadiness: () => void
}

export function useWorkspace() {
  return useOutletContext<WorkspaceContext>()
}

function Navigation({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Workspace navigation" className={collapsed ? 'workspace-nav collapsed' : 'workspace-nav'}>
      {navigation.map(({ group, routes }) => (
        <section key={group} aria-label={group}>
          {!collapsed && <h2>{group}</h2>}
          {routes.map(({ name, path, Icon }) => {
            const link = <NavLink key={name} to={path ? `/app/${path}` : '/app'} end={!path} onClick={onNavigate} aria-label={name}><Icon aria-hidden="true" />{!collapsed && <span>{name}</span>}</NavLink>
            return collapsed ? <Tooltip label={name} key={name}>{link}</Tooltip> : link
          })}
        </section>
      ))}
    </nav>
  )
}

function MobileNavigation() {
  const [open, setOpen] = useState(false)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><Button variant="icon" aria-label="Open workspace navigation"><Menu /></Button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="mobile-sidebar" aria-describedby={undefined}>
          <div className="sidebar-head"><Dialog.Title>Workspace</Dialog.Title><Dialog.Close asChild><Button variant="icon" aria-label="Close workspace navigation"><X /></Button></Dialog.Close></div>
          <Navigation onNavigate={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ReadinessBadge({ readiness }: { readiness: LoadState<Readiness> }) {
  if (readiness.kind === 'loading') return <Status>Checking readiness</Status>
  if (readiness.kind === 'error') return <Status tone="error">Readiness unavailable</Status>
  return readiness.data.status === 'ready'
    ? <Status tone="success">Backend ready</Status>
    : <Status tone="warning">Backend degraded</Status>
}

export function WorkspaceColumns({ children, inspector }: { children: ReactNode; inspector?: ReactNode }) {
  return <div className={inspector ? 'workspace-columns with-inspector' : 'workspace-columns'}><div>{children}</div>{inspector && <aside>{inspector}</aside>}</div>
}

export default function Workspace() {
  const [collapsed, setCollapsed] = useState(false)
  const [readiness, refreshReadiness] = useResource(fetchReadiness)
  const { user, signOut } = useAuth()
  const { pathname } = useLocation()
  const route = pathname.split('/')[2] ?? ''
  const title = navigation.flatMap(({ routes }) => routes).find(({ path }) => path === route)?.name ?? 'Page unavailable'
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar'

  return (
    <div className={`workspace ${collapsed ? 'workspace--collapsed' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      <aside className="desktop-sidebar">
        <div className="sidebar-head"><Brand compact={collapsed} /></div>
        <Navigation collapsed={collapsed} />
        {!collapsed && <p className="sidebar-foot"><span>STRATUM</span>Local research workspace</p>}
      </aside>
      <div className="workspace-main">
        <header className="workspace-bar">
          <div className="workspace-location">
            <div className="desktop-toggle"><Tooltip label={toggleLabel}><Button variant="icon" aria-label={toggleLabel} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</Button></Tooltip></div>
            <div className="mobile-toggle"><MobileNavigation /></div>
            <nav aria-label="Breadcrumb"><Link to="/app">Workspace</Link><ChevronRight aria-hidden="true" /><span aria-current="page">{pathname.split('/').length > 3 && route === 'wafers' ? 'Wafer detail' : title}</span></nav>
          </div>
          <div className="workspace-tools">
            <div className="workspace-ready" role="status"><ReadinessBadge readiness={readiness} /></div>
            <ThemeSwitch />
            <Dropdown trigger={<Button variant="icon" className="account-button" aria-label="Account menu"><UserRound /><ChevronDown /></Button>}>
              <MenuLabel className="account-email">{user?.email}</MenuLabel>
              <MenuItem asChild><Link to="/">Public website</Link></MenuItem>
              <MenuItem onSelect={signOut}>Log out</MenuItem>
            </Dropdown>
          </div>
        </header>
        <main id="main" className="workspace-content" tabIndex={-1}><Outlet context={{ readiness, refreshReadiness }} /></main>
      </div>
    </div>
  )
}
