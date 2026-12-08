// In API mode, the controls that would change data stay on screen but are disabled unless their
// module can be saved (data/writableModules.js). They are also disabled while the data is stale.
// In LocalStorage mode there is no sign-in provider, and `lockProps` adds nothing to a control.
//
//   const { readOnly, lockProps } = useReadOnly('bills')
//   <button title="Edit" onClick={edit} {...lockProps}>   (spread last, so its title wins)
//
// Without a module name, API mode is always read-only.
import { useAuth } from '../auth/AuthContext'
import { useAccountWrites } from '../context/AccountWrites'
import { WRITABLE_MODULES } from '../data/writableModules'

export const READ_ONLY_HINT = 'Not available in read-only mode'
export const STALE_HINT = 'Locked until your data reloads'

const LOCKED = Object.freeze({ disabled: true, title: READ_ONLY_HINT })
const LOCKED_STALE = Object.freeze({ disabled: true, title: STALE_HINT })
const UNLOCKED = Object.freeze({})

export default function useReadOnly(module) {
  const apiMode = useAuth() !== null
  const stale = useAccountWrites()?.stale
  if (!apiMode) return { readOnly: false, lockProps: UNLOCKED }
  if (!WRITABLE_MODULES.includes(module)) return { readOnly: true, lockProps: LOCKED }
  if (stale) return { readOnly: true, lockProps: LOCKED_STALE }
  return { readOnly: false, lockProps: UNLOCKED }
}
