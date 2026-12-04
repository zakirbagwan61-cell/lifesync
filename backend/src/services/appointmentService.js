// Appointment rules: reading, changing, completing and reopening.
import { dateInZone } from '../utils/dates.js';
import { describeDue } from '../utils/dueState.js';
import { HttpError } from '../utils/httpError.js';
import { createRecordLimits } from '../utils/recordLimits.js';
import { requireActiveUser } from './session.js';

// An appointment that does not exist and another user's appointment give exactly the same answer.
const notFound = () => new HttpError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');

// The owner stays inside the server.
const toPublicAppointment = (appointment, today) => {
  const { dueState, daysUntil } = describeDue(appointment.date, appointment.completed, today);
  return {
    id: appointment.id,
    title: appointment.title,
    date: appointment.date,
    time: appointment.time,
    location: appointment.location,
    completed: appointment.completed,
    dueState,
    daysUntilDate: daysUntil,
    createdAt: appointment.createdAt,
    updatedAt: appointment.updatedAt,
  };
};

// Earliest date and time first. Sorting is stable, so ties keep creation order.
const byDateThenTime = (a, b) =>
  a.date.localeCompare(b.date) || a.time.localeCompare(b.time);

export function createAppointmentService({
  store,
  activity,
  clock = () => new Date(),
  recordLimits = createRecordLimits(),
}) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  const log = (repos, ownerId, action, appointment) =>
    activity.record(
      ownerId,
      { type: 'appointment', action, title: appointment.title, itemId: appointment.id },
      repos,
    );

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  // The expected state makes a repeat fail with 409, even if two requests arrive together.
  const setCompleted = (session, id, { completed, action, conflict }) =>
    change(session, async ({ repos, ownerId, today }) => {
      if (!(await repos.appointments.findById(ownerId, id))) throw notFound();
      const appointment = await repos.appointments.update(
        ownerId,
        id,
        { completed },
        { expect: { completed: !completed } },
      );
      if (!appointment) throw new HttpError(409, conflict.code, conflict.message);
      await log(repos, ownerId, action, appointment);
      return toPublicAppointment(appointment, today);
    });

  return {
    async list(user, { status } = {}) {
      const where = status ? { completed: status === 'completed' } : {};
      const today = todayFor(user);
      const appointments = (await store.repos.appointments.list(user.id, where))
        .map((appointment) => toPublicAppointment(appointment, today))
        .filter((appointment) => status !== 'overdue' || appointment.dueState === 'overdue');
      return appointments.sort(byDateThenTime);
    },

    async get(user, id) {
      const appointment = await store.repos.appointments.findById(user.id, id);
      if (!appointment) throw notFound();
      return toPublicAppointment(appointment, todayFor(user));
    },

    create: (session, data) =>
      change(session, async ({ repos, ownerId, today }) => {
        await recordLimits.ensureRoom(repos, ownerId, 'appointments');
        const appointment = await repos.appointments.create(ownerId, { ...data, completed: false });
        await log(repos, ownerId, 'added', appointment);
        return toPublicAppointment(appointment, today);
      }),

    update: (session, id, changes) =>
      change(session, async ({ repos, ownerId, today }) => {
        const appointment = await repos.appointments.update(ownerId, id, changes);
        if (!appointment) throw notFound();
        await log(repos, ownerId, 'updated', appointment);
        return toPublicAppointment(appointment, today);
      }),

    remove: (session, id) =>
      change(session, async ({ repos, ownerId }) => {
        const appointment = await repos.appointments.delete(ownerId, id);
        if (!appointment) throw notFound();
        await log(repos, ownerId, 'deleted', appointment);
        return appointment.id;
      }),

    complete: (session, id) =>
      setCompleted(session, id, {
        completed: true,
        action: 'completed',
        conflict: {
          code: 'APPOINTMENT_ALREADY_COMPLETED',
          message: 'This appointment is already completed',
        },
      }),

    reopen: (session, id) =>
      setCompleted(session, id, {
        completed: false,
        action: 'reopened',
        conflict: {
          code: 'APPOINTMENT_NOT_COMPLETED',
          message: 'This appointment is not completed',
        },
      }),
  };
}
