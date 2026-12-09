import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Plus, Pencil, Trash2, Circle, CheckCircle, Clock, AlertTriangle, CalendarDays,
  CheckSquare, MapPin,
} from 'lucide-react'
import { useApp } from '../context/AppContext'
import PageHeader from '../components/common/PageHeader'
import StatCard from '../components/common/StatCard'
import StatusBadge from '../components/common/StatusBadge'
import EmptyState from '../components/common/EmptyState'
import Modal from '../components/common/Modal'
import ItemForm from '../components/common/ItemForm'
import Tabs, { tabPanelProps } from '../components/common/Tabs'
import { formatDate, daysUntil } from '../utils/helpers'
import { PRIORITIES, taskFields, appointmentFields } from '../utils/fields'
import { useConfirm } from '../context/ConfirmContext'
import { dueStatus, formatTime } from '../utils/display'
import useFocusItem from '../hooks/useFocusItem'
import useReadOnly from '../hooks/useReadOnly'
import useTaskActions from '../hooks/useTaskActions'
import useToday from '../hooks/useToday'
import { useAccountWrites } from '../context/AccountWrites'
import { NEW_APPOINTMENT_KEY } from '../data/appointmentActions'
import { NEW_TASK_KEY } from '../data/taskActions'
import { whenSaved } from '../data/writes'

const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 } // used for sorting

export default function Tasks() {
  const {
    tasks, addTask, updateTask,
    appointments, addAppointment, updateAppointment,
  } = useApp()
  const confirm = useConfirm()
  const { toggle, remove, isSaving, savingProps, isSavingItem, savingItemProps, sayFailed } = useTaskActions()
  const apiMode = useAccountWrites() !== null
  useToday() // re-renders at midnight, so the due badges and counts stay correct

  const [tab, setTab] = useState('tasks') // 'tasks' | 'appointments'
  // Each tab remembers its own status filter: 'pending' | 'completed' | 'all'
  const [statusFilters, setStatusFilters] = useState({ tasks: 'pending', appointments: 'pending' })
  const [priorityFilter, setPriorityFilter] = useState('All')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState(null) // null = adding something new

  const isTasks = tab === 'tasks'
  const kind = isTasks ? 'task' : 'appointment'
  const newKey = isTasks ? NEW_TASK_KEY : NEW_APPOINTMENT_KEY
  const { lockProps } = useReadOnly(isTasks ? 'tasks' : 'appointments')
  const statusFilter = statusFilters[tab]
  const setStatusFilter = (value) => setStatusFilters((current) => ({ ...current, [tab]: value }))

  // Opened from Quick Add ("/tasks?tab=appointments"): show the Appointments tab. A link that also has
  // ?focus is left to useFocusItem. The parameter is removed, so a refresh opens the default tab.
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const hasFocus = searchParams.has('focus')
  useEffect(() => {
    if (!tabParam || hasFocus) return
    if (tabParam === 'appointments') setTab('appointments')
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('tab')
        return next
      },
      { replace: true }
    )
  }, [tabParam, hasFocus, setSearchParams])

  // Opened from a link such as Search ("/tasks?focus=<id>"): open the right tab, show every status, highlight the row.
  useFocusItem((id, tabParam) => {
    const target = tabParam === 'appointments' || appointments.some((a) => a.id === id) ? 'appointments' : 'tasks'
    setTab(target)
    setStatusFilters((current) => ({ ...current, [target]: 'all' }))
    setPriorityFilter('All')
  })

  // ----- Numbers for the stat cards and tab labels -----
  const pendingTasks = tasks.filter((t) => !t.completed)
  const completedTasks = tasks.length - pendingTasks.length
  const overdueTasks = pendingTasks.filter((t) => daysUntil(t.deadline) < 0).length
  const pendingAppointments = appointments.filter((a) => !a.completed)
  const upcomingAppointments = pendingAppointments.filter((a) => daysUntil(a.date) >= 0).length
  const overdueAppointments = pendingAppointments.length - upcomingAppointments // pending and already in the past

  // ----- Lists to show -----
  const matchesStatus = (item) =>
    statusFilter === 'all' || (statusFilter === 'completed' ? item.completed : !item.completed)

  // Tasks: earliest deadline first; same deadline -> higher priority first.
  const visibleTasks = tasks
    .filter(matchesStatus)
    .filter((t) => priorityFilter === 'All' || t.priority === priorityFilter)
    .sort(
      (a, b) =>
        a.deadline.localeCompare(b.deadline) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    )

  // Appointments: earliest date and time first.
  const visibleAppointments = appointments
    .filter(matchesStatus)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))

  const visible = isTasks ? visibleTasks : visibleAppointments

  // ----- Add / edit / delete -----
  // A form may still be waiting when the user leaves the page: a failure is then said in a message.
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])

  // In API mode a row leaves the list only once the server has answered, taking the focus with it.
  const changing = useRef(new Map()) // id -> whether it was done when the change was asked for
  const watch = (item) => {
    if (apiMode) changing.current.set(item.id, item.completed)
  }
  useEffect(() => {
    for (const [id, wasDone] of changing.current) {
      const item = tasks.find((t) => t.id === id) ?? appointments.find((a) => a.id === id)
      if (item && item.completed === wasDone) continue // nothing has changed yet
      changing.current.delete(id)
      if (document.querySelector(`tr[data-item-id="${CSS.escape(id)}"]`)) continue // still listed
      if (document.activeElement !== document.body) continue
      const heading = document.querySelector('main h1')
      heading?.setAttribute('tabindex', '-1')
      heading?.focus()
    }
  }, [tasks, appointments])

  const openAdd = () => {
    if (isSaving(newKey)) return
    setEditingItem(null)
    setModalOpen(true)
  }
  const openEdit = (item) => {
    if (isSavingItem(kind, item.id)) return
    setEditingItem(item)
    setModalOpen(true)
  }
  const closeModal = () => setModalOpen(false)

  // The form stays open until the change is saved.
  const handleSubmit = (values) => {
    const add = isTasks ? addTask : addAppointment
    const update = isTasks ? updateTask : updateAppointment
    const result = editingItem ? update(editingItem.id, values, editingItem) : add(values)
    return whenSaved(result, closeModal, (outcome) => {
      if (!onPage.current) sayFailed((editingItem ?? values).title)(outcome)
    })
  }

  const handleToggle = (item) => {
    if (isSavingItem(kind, item.id)) return
    watch(item)
    toggle(kind, item)
  }

  const handleDelete = async (item) => {
    if (isSavingItem(kind, item.id)) return
    const ok = await confirm({ title: `Delete ${isTasks ? 'task' : 'appointment'}`, message: `Delete "${item.title}"? This cannot be undone.` })
    if (!ok) return
    watch(item)
    remove(kind, item)
  }

  const noun = isTasks ? 'task' : 'appointment'

  return (
    <>
      <PageHeader
        title="Tasks & Appointments"
        subtitle="Plan your day with tasks, priorities and appointments."
        action={
          <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(newKey)}>
            <Plus size={18} /> Add {noun}
          </button>
        }
      />

      <div className="stat-grid">
        <StatCard label="Pending tasks" value={pendingTasks.length} icon={Clock} tone="warning" />
        <StatCard label="Completed tasks" value={completedTasks} icon={CheckCircle} tone="success" />
        <StatCard label="Overdue tasks" value={overdueTasks} icon={AlertTriangle} tone="danger" />
        <StatCard label="Upcoming appointments" value={upcomingAppointments} icon={CalendarDays} tone="primary" />
      </div>

      {/* Tabs + filters */}
      <div className="toolbar">
        <Tabs
          id="tasks-tabs"
          label="Tasks or appointments"
          tabs={[
            { key: 'tasks', label: `Tasks (${pendingTasks.length} pending)` },
            {
              key: 'appointments',
              label: `Appointments (${pendingAppointments.length} pending${overdueAppointments ? `, ${overdueAppointments} overdue` : ''})`,
            },
          ]}
          value={tab}
          onChange={setTab}
        />

        <div className="toolbar-filters">
          <select className="filter-select" aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
            <option value="all">All</option>
          </select>

          {isTasks && (
            <select className="filter-select" aria-label="Filter by priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="All">All priorities</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div {...tabPanelProps('tasks-tabs', tab)}>
      {visible.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title={`No ${noun}s here`}
          message={`Add a ${noun}, or change the filters above.`}
          action={
            <button className="btn-primary" onClick={openAdd} {...lockProps} {...savingProps(newKey)}>
              <Plus size={18} /> Add {noun}
            </button>
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th><span className="sr-only">Done</span></th>
                <th>{isTasks ? 'Task' : 'Appointment'}</th>
                {isTasks ? <th>Priority</th> : <th>Location</th>}
                <th>{isTasks ? 'Deadline' : 'Date & time'}</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => {
                const date = isTasks ? item.deadline : item.date
                const saving = savingItemProps(kind, item.id)
                return (
                  <tr key={item.id} data-item-id={item.id}>
                    {/* Round button: click to mark done / not done */}
                    <td className="col-check">
                      <button
                        className={`check-btn ${item.completed ? 'done' : ''}`}
                        title={item.completed ? 'Mark as pending' : 'Mark as done'}
                        aria-label={`${item.completed ? 'Mark as pending' : 'Mark as done'}: ${item.title}`}
                        onClick={() => handleToggle(item)}
                        {...lockProps}
                        {...saving}
                      >
                        {item.completed ? <CheckCircle size={22} /> : <Circle size={22} />}
                      </button>
                    </td>
                    <td className={item.completed ? 'done-text' : ''}>
                      <strong>{item.title}</strong>
                    </td>
                    <td data-label={isTasks ? 'Priority' : 'Location'}>
                      {isTasks ? (
                        <StatusBadge status={item.priority.toLowerCase()} />
                      ) : item.location ? (
                        <span className="muted-inline"><MapPin size={14} /> {item.location}</span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td data-label={isTasks ? 'Deadline' : 'Date & time'}>
                      {formatDate(date)}
                      {!isTasks && <span className="muted"> · {formatTime(item.time)}</span>}
                      <div>
                        <StatusBadge status={dueStatus(date, item.completed)} />
                      </div>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Edit" aria-label={`Edit ${item.title}`} onClick={() => openEdit(item)} {...lockProps} {...saving}>
                          <Pencil size={18} />
                        </button>
                        <button className="icon-btn" title="Delete" aria-label={`Delete ${item.title}`} onClick={() => handleDelete(item)} {...lockProps} {...saving}>
                          <Trash2 size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>

      {/* The same modal is used for adding and editing, for both tasks and appointments */}
      <Modal isOpen={modalOpen} title={`${editingItem ? 'Edit' : 'Add'} ${noun}`} onClose={closeModal}>
        <ItemForm
          fields={isTasks ? taskFields : appointmentFields}
          initialValues={editingItem}
          onSubmit={handleSubmit}
          onCancel={closeModal}
          submitLabel={editingItem ? 'Save changes' : `Add ${noun}`}
        />
      </Modal>
    </>
  )
}