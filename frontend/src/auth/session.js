// The login session of this browser tab: the token and when it expires, nothing else.
// It is kept in sessionStorage, so it survives a reload and ends when the tab is closed.
// LocalStorage is never used here.
export const SESSION_KEY = 'lifesync_session'

export const isSession = (value) =>
  !!value &&
  typeof value.token === 'string' &&
  /^[\x21-\x7e]+$/.test(value.token) && // must be usable in a request header
  typeof value.expiresAt === 'string' &&
  !Number.isNaN(Date.parse(value.expiresAt))

function tabStorage() {
  try {
    return window.sessionStorage
  } catch {
    return null // blocked by the browser's settings
  }
}

// If the browser refuses sessionStorage, the session is kept in memory and ends with a reload.
export function createSessionStore(storage = tabStorage()) {
  const forget = () => {
    try {
      storage?.removeItem(SESSION_KEY)
    } catch {
      // nothing more can be done
    }
  }

  const load = () => {
    try {
      const text = storage?.getItem(SESSION_KEY)
      if (!text) return null
      const saved = JSON.parse(text)
      if (isSession(saved)) return { token: saved.token, expiresAt: saved.expiresAt }
    } catch {
      // unreadable: dropped below
    }
    forget()
    return null
  }

  let current = load()

  return {
    read: () => current,
    write({ token, expiresAt }) {
      current = { token, expiresAt }
      try {
        storage?.setItem(SESSION_KEY, JSON.stringify(current))
      } catch {
        forget() // never leave an older token behind
      }
    },
    clear() {
      current = null
      forget()
    },
  }
}
