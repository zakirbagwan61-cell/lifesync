import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/client'
import { describeAuthError, validateLogin, validateRegister } from './validation'

const good = { name: 'Asha', email: 'asha@example.test', password: 'long enough', confirmPassword: 'long enough' }
const errorsFor = (changes) => validateRegister({ ...good, ...changes })

describe('registration rules', () => {
  it('accepts good values', () => {
    expect(validateRegister(good)).toEqual({})
  })

  it.each([
    ['name', '   '],
    ['name', 'x'.repeat(61)],
    ['name', 'bell\u0007'],
    ['email', ''],
    ['email', 'not-an-email'],
    ['email', `${'x'.repeat(250)}@a.in`],
  ])('refuses the %s %j', (field, value) => {
    expect(errorsFor({ [field]: value })[field]).toBeTruthy()
  })

  it.each(['', 'short', 'x'.repeat(73), 'é'.repeat(37)])('refuses the password %j', (password) => {
    expect(errorsFor({ password, confirmPassword: password }).password).toBeTruthy()
  })

  it.each(['x'.repeat(72), '        ', '😀'.repeat(8)])('accepts the password %j without trimming it', (password) => {
    expect(errorsFor({ password, confirmPassword: password })).toEqual({})
  })

  it('needs the password typed twice, exactly', () => {
    expect(errorsFor({ confirmPassword: '' }).confirmPassword).toBe('Please type the password again')
    expect(errorsFor({ confirmPassword: 'long enough ' }).confirmPassword).toBe('The passwords do not match')
  })
})

describe('sign-in rules', () => {
  it('only requires an email address and some password', () => {
    expect(validateLogin({ email: 'a@example.test', password: 'x' })).toEqual({})
    expect(Object.keys(validateLogin({ email: '', password: '' }))).toEqual(['email', 'password'])
    expect(validateLogin({ email: 'a@example.test', password: 'x'.repeat(1001) }).password).toBeTruthy()
  })
})

describe('wording for refusals', () => {
  const describeCode = (code, extra, options) => describeAuthError(new ApiError({ code, ...extra }), options)

  it('puts field messages on their fields and the rest in the form message', () => {
    const result = describeCode(
      'VALIDATION_ERROR',
      { message: 'Please check the highlighted fields', fields: { email: 'Bad email', extra: 'Unknown field' } },
      { fieldNames: ['email'] }
    )
    expect(result).toEqual({ fields: { email: 'Bad email' }, message: 'Please check the highlighted fields. extra: Unknown field' })
  })

  it('does not say which part of a sign-in was wrong', () => {
    expect(describeCode('INVALID_CREDENTIALS').message).toBe('Email or password is incorrect.')
  })

  it.each([
    [null, 'later.'],
    [1, 'in 1 second.'],
    [30, 'in 30 seconds.'],
    [900, 'in 15 minutes.'],
  ])('says when to retry after too many attempts (%s seconds)', (retryAfter, text) => {
    expect(describeCode('TOO_MANY_REQUESTS', { retryAfter }).message).toContain(text)
  })

  it.each(['NETWORK_ERROR', 'HTTP_ERROR', 'TIMEOUT'])('warns on %s that a registration may have worked', (code) => {
    expect(describeCode(code, {}, { registering: true }).message).toContain('may have been created')
    expect(describeCode(code).message).not.toContain('may have been created')
  })

  it('gives the request ID for unexpected failures, and never the raw message', () => {
    const result = describeCode('INTERNAL_ERROR', { message: 'secret detail', requestId: 'req-9' })
    expect(result.message).toContain('req-9')
    expect(result.message).not.toContain('secret')
    expect(describeAuthError(new TypeError('boom')).message).toBe('Something went wrong. Please try again.')
  })
})
