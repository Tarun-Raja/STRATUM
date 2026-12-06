import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../app/App'
import { detail } from './explorerFixtures'
import { envelope, model, ready, token, user, wafers } from './fixtures'

const mockFetch = vi.fn<typeof fetch>()
const paths: Record<string, unknown> = {
  '/api/v1/auth/login': token,
  '/api/v1/auth/me': user,
  '/api/v1/wafers': wafers,
  ['/api/v1/wafers/' + detail.id]: detail,
  '/api/v1/models/current': model,
  '/health/ready': ready,
}

function defaultResponse(input: Parameters<typeof fetch>[0]) {
  const { pathname } = new URL(String(input))
  if (!(pathname in paths)) throw new Error('Unexpected test request')
  return Response.json(paths[pathname])
}

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch)
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (input) => defaultResponse(input))
})

function open(path: string) {
  const interaction = userEvent.setup()
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
  return interaction
}

async function fillLogin(interaction: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { name: 'Sign in to STRATUM' })
  await interaction.type(screen.getByLabelText('Email address'), user.email)
  await interaction.type(screen.getByLabelText('Password', { selector: 'input' }), 'synthetic test password')
  await interaction.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('STRATUM application', () => {
  it('renders all landing chapters and points both workspace CTAs at login', async () => {
    open('/')
    await screen.findByRole('heading', { name: /Precision at every layer/ })
    expect(screen.getByRole('heading', { name: 'From process to prediction.' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Measured against time.' })).toBeVisible()
    expect(screen.getByText('0.786%')).toBeVisible()
    expect(screen.getByText('0.836%')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Enter workspace' })).toHaveAttribute('href', '/login')
    expect(screen.getByRole('link', { name: 'Enter STRATUM' })).toHaveAttribute('href', '/login')
    expect(screen.getByRole('link', { name: 'Method' })).toHaveAttribute('href', '#signal')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('validates registration locally and switches password visibility', async () => {
    const interaction = open('/register')
    await screen.findByRole('heading', { name: 'Create an account' })
    await interaction.click(screen.getByRole('button', { name: 'Create account' }))
    expect(screen.getByText('Enter a valid email address.')).toBeVisible()
    expect(screen.getByLabelText('Email address')).toHaveFocus()
    const password = screen.getByLabelText('Password', { selector: 'input' })
    expect(password).toHaveAccessibleDescription('Use 12 to 128 characters.')
    await interaction.click(screen.getByRole('button', { name: 'Show password' }))
    expect(password).toHaveAttribute('type', 'text')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('registers, handles the ID-only response, and goes to sign-in without logging in', async () => {
    mockFetch.mockResolvedValue(Response.json({ id: user.id }, { status: 201 }))
    const interaction = open('/register')
    await interaction.type(await screen.findByLabelText('Email address'), user.email)
    await interaction.type(screen.getByLabelText('Password', { selector: 'input' }), 'synthetic test password')
    await interaction.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created. Sign in with your new credentials.')).toBeVisible()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(String(mockFetch.mock.calls[0]?.[0])).toMatch(/auth\/register$/)
  })

  it('handles duplicate registration', async () => {
    mockFetch.mockResolvedValue(Response.json(envelope('email_conflict', 'Email already registered'), { status: 409 }))
    const interaction = open('/register')
    await interaction.type(await screen.findByLabelText('Email address'), user.email)
    await interaction.type(screen.getByLabelText('Password', { selector: 'input' }), 'synthetic test password')
    await interaction.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('An account with this email already exists.')
  })

  it('guards a deep route and restores it after login plus profile retrieval', async () => {
    const interaction = open('/app/wafers/' + detail.id)
    await fillLogin(interaction)
    expect(await screen.findByRole('heading', { name: detail.source_wafer_id! })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Manufacturing record' })).toBeVisible()
    const [, request] = mockFetch.mock.calls.find(([url]) => String(url).endsWith('/auth/me'))!
    expect(new Headers(request?.headers).get('Authorization')).toBe(`Bearer ${token.access_token}`)
    expect(Object.values(localStorage)).not.toContain(token.access_token)
    expect(sessionStorage.length).toBe(0)
  })

  it('shows invalid credentials without creating a session', async () => {
    mockFetch.mockResolvedValue(Response.json(envelope('unauthorized', 'Invalid credentials'), { status: 401 }))
    await fillLogin(open('/login'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('shows the backend rate-limit wait and prevents immediate resubmission', async () => {
    mockFetch.mockResolvedValue(Response.json(envelope('login_throttled', 'Too many login attempts'), { status: 429, headers: { 'Retry-After': '5' } }))
    await fillLogin(open('/login'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts')
    expect(screen.getByRole('button', { name: /Try again in/ })).toBeDisabled()
  })

  it('clears an invalid session after a protected 401', async () => {
    mockFetch.mockImplementation(async (input) => String(input).includes('/wafers')
      ? Response.json(envelope('unauthorized', 'Invalid or expired token'), { status: 401 })
      : defaultResponse(input))
    await fillLogin(open('/login'))
    expect(await screen.findByText('Your session expired or is no longer valid. Sign in again.')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument()
  })

  it('uses the wafer total from the page envelope and handles missing fields', async () => {
    await fillLogin(open('/login'))
    expect(await screen.findByText('27')).toBeVisible()
    expect(screen.getByRole('table', { name: 'Recent owned wafers' })).toBeVisible()
    expect(screen.getAllByText('Unavailable')).toHaveLength(3)
    expect(await screen.findByText('1.230000%')).toBeVisible()
  })

  it('applies the theme preference without persisting authentication', async () => {
    const interaction = open('/login')
    await interaction.click(await screen.findByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect({ ...localStorage }).toEqual({ 'stratum-theme': 'light' })
  })
})
