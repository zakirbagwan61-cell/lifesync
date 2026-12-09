// Which kinds of data API mode may change. Nothing else is sent to the backend: the write layer
// (context/AccountData.jsx) refuses it, and the controls stay disabled (hooks/useReadOnly.js).
//
// Each is switched on by its own integration step, by adding its key here.
export const WRITABLE_MODULES = Object.freeze([
  'bills',
  'documents',
  'subscriptions',
  'tasks',
  'appointments',
  'snoozes',
  'activity',
])

// How the notice at the top of the app names them.
export const MODULE_LABELS = Object.freeze({
  bills: 'Bills',
  documents: 'Documents',
  subscriptions: 'Subscriptions',
  tasks: 'Tasks',
  appointments: 'Appointments',
  snoozes: 'Reminder snoozes',
  activity: 'Activity history',
})
