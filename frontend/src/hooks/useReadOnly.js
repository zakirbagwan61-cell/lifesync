// API mode is read-only: the controls that would change data stay on screen but are disabled.
// In LocalStorage mode there is no sign-in provider, and `lockProps` adds nothing to a control.
//
//   const { readOnly, lockProps } = useReadOnly()
//   <button title="Edit" onClick={edit} {...lockProps}>   (spread last, so its title wins)
import { useAuth } from '../auth/AuthContext'

export const READ_ONLY_HINT = 'Not available in read-only mode'

const LOCKED = Object.freeze({ disabled: true, title: READ_ONLY_HINT })
const UNLOCKED = Object.freeze({})

export default function useReadOnly() {
  const readOnly = useAuth() !== null
  return { readOnly, lockProps: readOnly ? LOCKED : UNLOCKED }
}
