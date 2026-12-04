// A small client for the LifeSync backend (see backend/API.md). No page uses it yet.
//
//   const api = createApiClient()
//   const { bills } = await api.get('/bills', { query: { status: 'pending' } })
//
// The backend answers { success: true, data } or { success: false, error: { code, message, fields } }.
// A request resolves with `data`, and rejects with an ApiError for everything else, except when the
// caller cancels it through `signal`: then the usual AbortError comes through.
//
// The client keeps nothing: it does not read or write any browser storage. A login token, when there
// is one, is supplied by the `getToken` function. When the backend refuses that token,
// `onUnauthorized(token)` is told which one it was.

export const DEFAULT_BASE_URL = '/api' // relative: the Vite proxy forwards it in development
export const DEFAULT_TIMEOUT_MS = 30000

// `status` is the HTTP status, or 0 when no answer arrived. `code` is the backend's error code, or
// one of NETWORK_ERROR, TIMEOUT, HTTP_ERROR (a failure without the usual body, for example when the
// proxy cannot reach the backend) and INVALID_RESPONSE.
export class ApiError extends Error {
  constructor({ status = 0, code, message, fields, requestId = null, retryAfter = null, cause }) {
    super(message, { cause })
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields // { fieldName: message }, only for field errors
    this.requestId = requestId // quote it to find the request in the server log
    this.retryAfter = retryAfter // seconds to wait, when the server says so
  }
}

// Only paths below the base address are accepted, so a request (and its token) cannot go elsewhere.
function checkPath(path) {
  const isLocal =
    typeof path === 'string' &&
    /^\/(?!\/)[^?#\\]*$/.test(path) &&
    !path.split('/').some((part) => /^(\.|%2e){1,2}$/i.test(part))
  if (!isLocal) {
    throw new TypeError('An API path must start with one "/" and have no "..", "?" or "#". Pass query values as `query`.')
  }
}

// Empty values are left out: the backend refuses fields it does not expect.
function toQueryString(query = {}) {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.append(name, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function readAnswer(response, text) {
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    payload = undefined
  }

  if (response.ok && payload?.success === true && payload.data !== undefined) return payload.data

  const retryAfter = response.headers.get('Retry-After')
  const details = {
    status: response.status,
    requestId: response.headers.get('X-Request-Id'),
    retryAfter: /^\d+$/.test(retryAfter ?? '') ? Number(retryAfter) : null,
  }
  const error = payload?.success === false ? payload.error : undefined
  if (!response.ok && typeof error?.code === 'string') {
    throw new ApiError({ ...details, code: error.code, message: error.message, fields: error.fields })
  }
  if (!response.ok) {
    throw new ApiError({ ...details, code: 'HTTP_ERROR', message: `The server could not complete the request (status ${response.status})` })
  }
  throw new ApiError({ ...details, code: 'INVALID_RESPONSE', message: 'The server sent an answer that could not be read' })
}

export function createApiClient({
  baseUrl = DEFAULT_BASE_URL,
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
  getToken,
  onUnauthorized,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const base = baseUrl.replace(/\/+$/, '')

  async function request(path, { method = 'GET', query, body, signal } = {}) {
    checkPath(path)
    signal?.throwIfAborted()

    const headers = { Accept: 'application/json' }
    const token = getToken?.()
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    // One controller for both reasons to give up: the time limit and the caller's own signal.
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel)

    let response
    let text
    try {
      response = await fetchImpl(`${base}${path}${toQueryString(query)}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit', // the backend uses no cookies
        signal: controller.signal,
      })
      text = await response.text()
    } catch (cause) {
      if (signal?.aborted) throw signal.reason
      throw new ApiError(
        timedOut
          ? { code: 'TIMEOUT', message: 'The server took too long to answer', cause }
          : { code: 'NETWORK_ERROR', message: 'Could not reach the server', cause }
      )
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }

    try {
      return readAnswer(response, text)
    } catch (error) {
      // Not for a wrong password at sign-in, which is also a 401 but has another code.
      if (token && error.status === 401 && error.code === 'UNAUTHORIZED') onUnauthorized?.(token)
      throw error
    }
  }

  const using = (method) => (path, options) => request(path, { ...options, method })

  return {
    request,
    get: using('GET'),
    post: using('POST'),
    put: using('PUT'),
    patch: using('PATCH'),
    delete: using('DELETE'),
  }
}
