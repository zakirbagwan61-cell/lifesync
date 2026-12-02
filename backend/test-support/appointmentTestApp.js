// Appointment tests reuse the bill test app: it starts the whole API with a controllable clock.
import assert from 'node:assert/strict';
import { startBillApp } from './billTestApp.js';

export { START } from './billTestApp.js';

export const sampleAppointment = (extra = {}) => ({
  title: 'Dentist check-up',
  date: '2026-12-10',
  time: '10:30',
  location: 'Smile Dental Clinic',
  ...extra,
});

export async function startAppointmentApp(t, options) {
  const app = await startBillApp(t, options);

  async function signUp(name) {
    const user = await app.signUp(name);
    return {
      ...user,
      async addAppointment(extra) {
        const res = await user.as('POST', '/appointments', sampleAppointment(extra));
        assert.equal(res.status, 201, res.text);
        return res.data.appointment;
      },
      async appointments(query = '') {
        return (await user.as('GET', `/appointments${query}`)).data.appointments;
      },
      complete: (appointment) => user.as('PATCH', `/appointments/${appointment.id}/complete`),
      reopen: (appointment) => user.as('PATCH', `/appointments/${appointment.id}/reopen`),
    };
  }

  return { ...app, signUp };
}
