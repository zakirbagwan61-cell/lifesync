import { describe, expect, it } from 'vitest'
import { MODULE_LABELS, WRITABLE_MODULES } from './writableModules'

// The modules API mode may change. Anything else stays locked, so a module is only switched on by
// deliberately adding it here and to this list.
const APPROVED = ['bills', 'documents', 'subscriptions', 'tasks', 'appointments', 'snoozes', 'activity']

describe('writable modules', () => {
  it('are exactly the approved seven', () => {
    expect([...WRITABLE_MODULES].sort()).toEqual([...APPROVED].sort())
  })

  it('each have a name for the notice, and no other module has one', () => {
    expect(Object.keys(MODULE_LABELS).sort()).toEqual([...APPROVED].sort())
  })

  it('cannot be changed while the app runs', () => {
    expect(Object.isFrozen(WRITABLE_MODULES)).toBe(true)
    expect(Object.isFrozen(MODULE_LABELS)).toBe(true)
  })

  it.each(['profile', 'account', 'reset', 'import', 'password', 'settings', ''])('does not include %j', (name) => {
    expect(WRITABLE_MODULES).not.toContain(name)
  })
})
