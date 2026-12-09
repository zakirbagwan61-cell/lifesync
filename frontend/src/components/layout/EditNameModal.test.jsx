// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import AuthRoot from '../../auth/AuthRoot'
import { SESSION_KEY } from '../../auth/session'
import { AppProvider } from '../../context/AppContext'
import { ConfirmProvider } from '../../context/ConfirmContext'
import { ToastProvider } from '../../context/ToastContext'
import { apiAnswers } from '../../test/apiFixtures'
import { seedStorage, storageFixture } from '../../test/fixtures'
import { freezeToday, renderApp } from '../../test/render'

const USER = { id: 'u1', name: 'Backend Ravi', email: 'ravi@example.test' }
const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }

const ok = (data) => new Response(JSON.stringify({ success: true, data }))
const refused = (status, code, extra) =>
  new Response(JSON.stringify({ success: false, error: { code, message: code, ...extra } }), { status })

function start(patch) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const table = {
    'GET /api/auth/me': () => ok({ user: USER }),
    'PATCH /api/auth/me': patch,
    ...Object.fromEntries(Object.entries(apiAnswers()).map(([url, data]) => [`GET ${url}`, () => ok(data)])),
  }
  const fetch = vi.fn(async (url, init) => table[`${init.method} ${url}`](init))
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/']}>
      <AuthRoot dataSource="api" clientOptions={{ fetch }}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>
              <App />
            </ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </AuthRoot>
    </MemoryRouter>
  )
  return { user, fetch }
}

const patches = (fetch) => fetch.mock.calls.filter(([, init]) => init.method === 'PATCH').map(([, init]) => JSON.parse(init.body))
const openForm = async (user) => {
  await user.click(await screen.findByRole('button', { name: 'Edit name' }))
  return screen.findByRole('dialog', { name: 'Edit name' })
}
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

beforeEach(() => {
  freezeToday()
  seedStorage(storageFixture())
  localStorage.setItem('lifesync_user', JSON.stringify('Asha'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Edit name, in API mode', () => {
  it('starts from the account name, saves the new one and shows it in the sidebar and greeting', async () => {
    const { user, fetch } = start(() => ok({ user: { ...USER, name: 'Ravi K' } }))
    const dialog = await openForm(user)
    expect(within(dialog).getByLabelText(/Name/)).toHaveValue('Backend Ravi')
    const before = everythingSaved()

    await user.clear(within(dialog).getByLabelText(/Name/))
    await user.type(within(dialog).getByLabelText(/Name/), '  Ravi K  ')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit name' })).not.toBeInTheDocument())
    expect(patches(fetch)).toEqual([{ name: 'Ravi K' }])
    expect(screen.getByText('Ravi K', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /good .*, Ravi K/i })).toBeInTheDocument()
    expect(everythingSaved()).toEqual(before) // browser data untouched
  })

  it('sends nothing when the name is not changed', async () => {
    const { user, fetch } = start(() => ok({ user: USER }))
    const dialog = await openForm(user)
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit name' })).not.toBeInTheDocument())
    expect(patches(fetch)).toEqual([])
  })

  it('does not send an empty name', async () => {
    const { user, fetch } = start(() => ok({ user: USER }))
    const dialog = await openForm(user)
    await user.clear(within(dialog).getByLabelText(/Name/))
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
    expect(within(dialog).getByText('Name is required')).toBeInTheDocument()
    expect(patches(fetch)).toEqual([])
  })

  it("keeps the form open and shows the server's field error", async () => {
    const { user } = start(() => refused(400, 'VALIDATION_ERROR', { fields: { name: 'Name contains characters that are not allowed' } }))
    const dialog = await openForm(user)
    await user.type(within(dialog).getByLabelText(/Name/), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
    expect(await within(dialog).findByText('Name contains characters that are not allowed')).toBeInTheDocument()
    expect(screen.getByText('Backend Ravi', { selector: 'strong' })).toBeInTheDocument()
  })

  it('says the name may or may not have been saved after a server fault, and keeps the old name', async () => {
    const { user } = start(() => refused(500, 'INTERNAL_ERROR'))
    const dialog = await openForm(user)
    await user.type(within(dialog).getByLabelText(/Name/), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
    expect(await within(dialog).findByText(/may or may not have been saved/)).toBeInTheDocument()
    expect(screen.getByText('Backend Ravi', { selector: 'strong' })).toBeInTheDocument()
  })

  it('returns to sign-in when the token is refused', async () => {
    const { user } = start(() => refused(401, 'UNAUTHORIZED'))
    const dialog = await openForm(user)
    await user.type(within(dialog).getByLabelText(/Name/), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  })
})

describe('Edit name, in LocalStorage mode', () => {
  it('is not offered, and the saved name is left alone', async () => {
    renderApp('/')
    expect(screen.queryByRole('button', { name: 'Edit name' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset demo data' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('lifesync_user'))).toBe('Asha')
  })
})
