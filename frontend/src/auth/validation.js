// Rules for the sign-in and registration forms, matching the backend (backend/API.md), and the
// wording for its refusals. The backend checks everything again.
import { ApiError } from '../api/client'

export const MAX_NAME = 60
export const MAX_EMAIL = 254
export const MIN_PASSWORD_CHARACTERS = 8
export const MAX_PASSWORD_BYTES = 72

const CONTROL_CHARACTER = /(?![\t\n\r])\p{Cc}/u
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function nameError(value) {
  const name = value.trim()
  if (!name) return 'Name is required'
  if (name.length > MAX_NAME) return `Name cannot be longer than ${MAX_NAME} characters`
  if (CONTROL_CHARACTER.test(name)) return 'Name contains characters that are not allowed'
  return undefined
}

function emailError(value) {
  const email = value.trim()
  if (!email) return 'Email is required'
  if (email.length > MAX_EMAIL || !EMAIL_SHAPE.test(email)) return 'Email must be a valid email address'
  return undefined
}

// Passwords are never trimmed or changed.
function newPasswordError(value) {
  if (!value) return 'Password is required'
  if ([...value].length < MIN_PASSWORD_CHARACTERS) return `Password must be at least ${MIN_PASSWORD_CHARACTERS} characters`
  if (new TextEncoder().encode(value).length > MAX_PASSWORD_BYTES) return `Password is too long (${MAX_PASSWORD_BYTES} bytes at most)`
  return undefined
}

const onlyProblems = (errors) => Object.fromEntries(Object.entries(errors).filter(([, message]) => message))

export const validateLogin = ({ email, password }) =>
  onlyProblems({
    email: emailError(email),
    password: !password ? 'Password is required' : password.length > 1000 ? 'Password is too long' : undefined,
  })

export const validateRegister = ({ name, email, password, confirmPassword }) =>
  onlyProblems({
    name: nameError(name),
    email: emailError(email),
    password: newPasswordError(password),
    confirmPassword: !confirmPassword
      ? 'Please type the password again'
      : confirmPassword !== password
        ? 'The passwords do not match'
        : undefined,
  })

const UNREACHABLE = 'Could not reach the server. Check that it is running, then try again.'

function waitText(seconds) {
  if (!seconds) return 'later'
  if (seconds < 60) return `in ${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `in ${minutes} minute${minutes === 1 ? '' : 's'}`
}

// Turns a failed sign-in or registration into { message, fields } for the form.
// `fieldNames` are the fields on the form: a message for any other field goes into `message`.
export function describeAuthError(error, { fieldNames = [], registering = false } = {}) {
  const general = { message: 'Something went wrong. Please try again.', fields: {} }
  if (!(error instanceof ApiError)) return general

  switch (error.code) {
    case 'VALIDATION_ERROR':
    case 'EMAIL_TAKEN': {
      const entries = Object.entries(error.fields ?? {})
      const fields = Object.fromEntries(entries.filter(([name]) => fieldNames.includes(name)))
      const others = entries.filter(([name]) => !fieldNames.includes(name)).map(([name, text]) => `${name}: ${text}`)
      return { message: [error.message, ...others].filter(Boolean).join('. ') || general.message, fields }
    }
    case 'INVALID_CREDENTIALS':
      return { message: 'Email or password is incorrect.', fields: {} }
    case 'TOO_MANY_REQUESTS':
      return { message: `Too many attempts. Please try again ${waitText(error.retryAfter)}.`, fields: {} }
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
    case 'HTTP_ERROR': {
      const start = error.code === 'TIMEOUT' ? 'The server took too long to answer.' : UNREACHABLE
      // The request may have arrived even though the answer did not.
      const hint = registering ? ' Your account may have been created, so try signing in before registering again.' : ''
      return { message: start + hint, fields: {} }
    }
    default:
      return error.requestId
        ? { ...general, message: `${general.message} (Request ID: ${error.requestId})` }
        : general
  }
}
