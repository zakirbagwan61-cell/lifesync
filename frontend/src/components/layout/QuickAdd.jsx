import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../auth/AuthContext'
import { READ_ONLY_HINT } from '../../hooks/useReadOnly'
import { WRITABLE_MODULES } from '../../data/writableModules'
import { whenSaved } from '../../data/writes'
import Modal from '../common/Modal'
import ItemForm from '../common/ItemForm'
import { todayString } from '../../utils/helpers'
import { carryOverValues, hasCarriedChanges, mergeStartValues, rememberShared } from '../../utils/quickAdd'
import {
  billFields, documentFields, subscriptionFields, taskFields, appointmentFields,
} from '../../utils/fields'

// The things you can add from anywhere. `defaults` pre-fills the date with today.
const TYPES = [
  { key: 'bill', module: 'bills', label: 'Bill', path: '/bills', fields: billFields, defaults: () => ({ dueDate: todayString() }) },
  { key: 'task', module: 'tasks', label: 'Task', path: '/tasks', fields: taskFields, defaults: () => ({ deadline: todayString() }) },
  { key: 'appointment', module: 'appointments', label: 'Appointment', path: '/tasks?tab=appointments', fields: appointmentFields, defaults: () => ({ date: todayString() }) },
  { key: 'subscription', module: 'subscriptions', label: 'Subscription', path: '/subscriptions', fields: subscriptionFields, defaults: () => ({ nextRenewal: todayString() }) },
  { key: 'document', module: 'documents', label: 'Document', path: '/documents', fields: documentFields, defaults: () => ({}) },
]

// A popup that lets the user pick what to add, fill a short form, and save.
// Switching type keeps what was typed: name, amount and date move to the new form, and going back
// to a type restores its own entries. While a save is on its way the type cannot be switched, so the
// form stays to show whether it worked.
export default function QuickAdd({ isOpen, onClose }) {
  const navigate = useNavigate()
  const apiMode = useAuth() !== null
  // In API mode only the types that can be saved are offered. This is not the stale-data lock: a form
  // that is already open stays open then, with what was typed, and saving it is refused.
  const canAdd = (t) => !apiMode || WRITABLE_MODULES.includes(t.module)
  const { addBill, addTask, addAppointment, addSubscription, addDocument } = useApp()
  const [type, setType] = useState('bill')
  const [carried, setCarried] = useState({}) // values brought over from the previous type
  const latest = useRef(null) // what is typed in the form on screen
  const shared = useRef({}) // name, amount and date remembered from every form visited
  const drafts = useRef({}) // what was typed in each type's form before switching away
  const [saving, setSaving] = useState(false)
  const waiting = useRef(false) // set at once, so a click right after sending is ignored too

  // A fresh start every time the dialog is closed.
  useEffect(() => {
    if (!isOpen) {
      drafts.current = {}
      shared.current = {}
      latest.current = null
      setCarried({})
    }
  }, [isOpen])

  // Which context action saves each type.
  const adders = {
    bill: addBill,
    task: addTask,
    appointment: addAppointment,
    subscription: addSubscription,
    document: addDocument,
  }

  const current = TYPES.find((t) => t.key === type)
  const defaults = current.defaults()
  const startValues = mergeStartValues(defaults, drafts.current[type], carried)
  const kept = hasCarriedChanges(carried, defaults) || hasCarriedChanges(drafts.current[type], defaults)

  const switchType = (next) => {
    if (waiting.current || next === type) return
    const nextConfig = TYPES.find((t) => t.key === next)
    if (latest.current) drafts.current[type] = latest.current
    shared.current = rememberShared(shared.current, latest.current)
    setCarried(carryOverValues(shared.current, nextConfig.fields))
    latest.current = null
    setType(next)
  }

  const handleSubmit = (values) => {
    // Once saved, jump to the page so the user sees the new item.
    const result = whenSaved(adders[type](values), () => {
      onClose()
      navigate(current.path)
    })
    if (!result) return undefined // LocalStorage mode: already saved
    waiting.current = true
    setSaving(true)
    return result.then((outcome) => {
      waiting.current = false
      setSaving(false)
      return outcome
    })
  }

  // Added to the other types while a save is on its way. Not `disabled`, so a focused one keeps it.
  const heldProps = (t) => (saving && t.key !== type && canAdd(t) ? { 'aria-disabled': true, 'data-saving': true } : {})

  return (
    <Modal isOpen={isOpen && canAdd(current)} title="Quick Add" onClose={onClose}>
      <div className="type-chips">
        {TYPES.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`chip ${type === t.key ? 'active' : ''}`}
            onClick={() => switchType(t.key)}
            disabled={!canAdd(t)}
            title={canAdd(t) ? undefined : READ_ONLY_HINT}
            {...heldProps(t)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {kept && (
        <p className="muted quick-add-note" role="status">Your entries were kept. Check the fields below.</p>
      )}

      {/* key={type} builds a fresh form when the type changes; the typed values are passed back in */}
      <ItemForm
        key={type}
        fields={current.fields}
        initialValues={startValues}
        baselineValues={defaults}
        onValuesChange={(values) => { latest.current = values }}
        onSubmit={handleSubmit}
        onCancel={onClose}
        submitLabel={`Add ${current.label.toLowerCase()}`}
      />
    </Modal>
  )
}
