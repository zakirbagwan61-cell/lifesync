// The appointment actions of API mode: the same names as in the LocalStorage data layer, but each
// sends one request through the write layer (context/AccountWrites.js) and returns a promise of its
// outcome. The server logs the activity itself. An appointment has no completion date, so unlike a
// task it needs no time zone first.
import { failed } from './writes'

export const NEW_APPOINTMENT_KEY = 'appointments:new'
// One key for every change to an appointment, so two of them can never be on their way at once.
export const appointmentKey = (id) => `appointments:${id}`

const appointmentPath = (id) => `/appointments/${encodeURIComponent(id)}`

// `isPending(key)` answers for this moment, not for the last render (see data/taskActions.js).
export function createAppointmentActions({ write, edit, isPending }) {
  const change = (id, request) => write({ module: 'appointments', key: appointmentKey(id), ...request })

  return {
    addAppointment: (values) =>
      write({ module: 'appointments', key: NEW_APPOINTMENT_KEY, method: 'POST', path: '/appointments', body: values }),
    // `before` is the appointment as the form was opened with it: only what differs from that is sent.
    updateAppointment: (id, values, before) =>
      edit({ module: 'appointments', key: appointmentKey(id), path: appointmentPath(id), before, values }),
    deleteAppointment: (id) => change(id, { method: 'DELETE', path: appointmentPath(id) }),
    // `shown` and `undo` as for a task.
    toggleAppointment: async (id, shown, { undo = false } = {}) => {
      if (undo && isPending(appointmentKey(id))) {
        return failed('Not undone. This appointment is still being saved. You can reopen it from the Completed filter.')
      }
      return change(id, { method: 'PATCH', path: `${appointmentPath(id)}/${shown.completed ? 'reopen' : 'complete'}` })
    },
  }
}
