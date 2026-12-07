// @vitest-environment jsdom
// The crash screen's reset: what it deletes, and what API mode says about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import AuthRoot from '../../auth/AuthRoot'
import { SESSION_KEY } from '../../auth/session'
import { AppProvider } from '../../context/AppContext'
import { ConfirmProvider } from '../../context/ConfirmContext'
import { ToastProvider } from '../../context/ToastContext'
import { dataFetch, ok } from '../../test/apiFixtures'
import ErrorBoundary from './ErrorBoundary'

vi.mock('../../pages/CalendarPage', () => ({
  default: () => {
    throw new Error('test crash')
  },
}))

const SENTENCE = /This deletes only the data saved in this browser\. Your account data is not deleted or changed\./
const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }

function Broken() {
  throw new Error('test crash')
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {}) // the crashes are on purpose
})

afterEach(() => {
  vi.restoreAllMocks()
})

const askToReset = (user) => user.click(screen.getByRole('button', { name: 'Reset saved data' }))

describe.each([
  ['full screen', false],
  ['one page', true],
])('the reset confirmation (%s)', (_name, compact) => {
  const open = async (apiMode) => {
    const user = userEvent.setup()
    render(
      <ErrorBoundary compact={compact} apiMode={apiMode}>
        <Broken />
      </ErrorBoundary>
    )
    await askToReset(user)
    return user
  }

  it('says in API mode that account data is not affected', async () => {
    await open(true)
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(SENTENCE)
  })

  it('says nothing about accounts otherwise', async () => {
    await open(false)
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent(/account/i)
  })

  it.each([true, false])('deletes the same saved data (API mode: %s)', async (apiMode) => {
    localStorage.setItem('lifesync_bills', '[]')
    localStorage.setItem('lifesync_user', '"Asha"')
    localStorage.setItem('lifesync-theme', 'dark')
    localStorage.setItem('another_app', 'keep me')
    sessionStorage.setItem(SESSION_KEY, 'kept')
    const user = await open(apiMode)
    await user.click(screen.getByRole('button', { name: 'Delete everything' }))
    expect(Object.keys(localStorage).sort()).toEqual(['another_app', 'lifesync-theme'])
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('kept')
  })
})

it('is told about API mode when a page crashes in the signed-in app', async () => {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const fetch = dataFetch({ replies: { '/api/auth/me': () => ok({ user: { id: 'u1', name: 'Asha' } }) } })
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/calendar']}>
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
  await screen.findByText('This page ran into a problem')
  await askToReset(user)
  expect(screen.getByRole('alertdialog')).toHaveTextContent(SENTENCE)
})
