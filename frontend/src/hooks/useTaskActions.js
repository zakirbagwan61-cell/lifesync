// Finishing, reopening and deleting a task or an appointment, with what the user is told about each.
// Shared by the Tasks page, the Reminders page and the Dashboard. In LocalStorage mode an action has
// saved as soon as it returns; in API mode the message waits for the server's answer.
// `kind` is 'task' or 'appointment'.
import { useRef } from 'react'
import { useApp } from '../context/AppContext'
import { useToast } from '../context/ToastContext'
import { appointmentKey } from '../data/appointmentActions'
import { taskKey } from '../data/taskActions'
import { whenSaved } from '../data/writes'
import useSaving from './useSaving'

const KEYS = { task: taskKey, appointment: appointmentKey }

export default function useTaskActions() {
  const { toggleTask, toggleAppointment, deleteTask, deleteAppointment } = useApp()
  const { isSaving, savingProps } = useSaving()
  const toast = useToast()

  // An Undo button can be pressed a few seconds later, so it reads the newest functions from here.
  const latest = useRef({})
  latest.current = { task: toggleTask, appointment: toggleAppointment }

  const keyOf = (kind, id) => KEYS[kind](id)
  const sayFailed = (title) => ({ message }) => toast({ message: `"${title}": ${message}` })

  // Takes the whole item: whether it is done decides if it is finished or reopened.
  const toggle = (kind, item) => {
    if (isSaving(keyOf(kind, item.id))) return undefined
    return whenSaved(latest.current[kind](item.id, item), undefined, sayFailed(item.title))
  }

  // "Mark done" on a reminder is one click, so it offers Undo. Undo is left out when the data could
  // not be loaded again: changes are locked then.
  const markDone = (kind, id, title) => {
    if (isSaving(keyOf(kind, id))) return undefined
    const undo = () =>
      whenSaved(latest.current[kind](id, { completed: true }, { undo: true }), undefined, sayFailed(title))
    return whenSaved(
      latest.current[kind](id, { completed: false }),
      (outcome) => toast({ message: `"${title}" marked as done`, onAction: outcome?.stale ? undefined : undo }),
      sayFailed(title)
    )
  }

  const remove = (kind, item) => {
    const action = kind === 'task' ? deleteTask : deleteAppointment
    return whenSaved(action(item.id), undefined, sayFailed(item.title))
  }

  const savingItemProps = (kind, id) => savingProps(keyOf(kind, id))
  const isSavingItem = (kind, id) => isSaving(keyOf(kind, id))

  return { toggle, markDone, remove, isSaving, savingProps, isSavingItem, savingItemProps, sayFailed }
}
