import { useAuth } from '../../auth/AuthContext'
import { MAX_NAME } from '../../auth/validation'
import { describeFailure, failed } from '../../data/writes'
import Modal from '../common/Modal'
import ItemForm from '../common/ItemForm'

const FIELDS = [{ name: 'name', label: 'Name', type: 'text', required: true, maxLength: MAX_NAME }]

// API mode only: changes the account's name (PATCH /api/auth/me). The form stays open until the server
// answers, and shows its field errors. A request that gets no answer says the name may or may not have
// been saved, as for every other change. Nothing here touches browser storage.
export default function EditNameModal({ isOpen, onClose }) {
  const auth = useAuth()
  if (!auth?.user) return null
  const current = auth.user.name

  const save = async ({ name }) => {
    const next = name.trim()
    if (next === current) {
      onClose()
      return { status: 'saved', unchanged: true }
    }
    try {
      const user = await auth.updateName(next)
      if (!user) return { status: 'ignored' } // the session ended meanwhile
      onClose()
      return { status: 'saved', answer: user }
    } catch (error) {
      // A refused token has already ended the session (AuthContext).
      if (error.status === 401 && error.code === 'UNAUTHORIZED') return { status: 'ignored' }
      const failure = describeFailure(error)
      return failed(failure.message, failure.fields)
    }
  }

  return (
    <Modal isOpen={isOpen} title="Edit name" onClose={onClose}>
      <ItemForm fields={FIELDS} initialValues={{ name: current }} onSubmit={save} onCancel={onClose} submitLabel="Save name" />
    </Modal>
  )
}
