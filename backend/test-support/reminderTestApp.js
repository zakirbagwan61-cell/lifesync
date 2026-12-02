// Reminder tests reuse the bill test app: it starts the whole API with a controllable clock.
// "Today" is 1 December 2026 for a user in India, unless a test moves the clock.
import assert from 'node:assert/strict';
import { sampleAppointment } from './appointmentTestApp.js';
import { sampleBill, startBillApp } from './billTestApp.js';
import { sampleDocument } from './documentTestApp.js';
import { sampleSubscription } from './subscriptionTestApp.js';
import { sampleTask } from './taskTestApp.js';

export { START } from './billTestApp.js';

export async function startReminderApp(t, options) {
  const app = await startBillApp(t, options);

  async function signUp(name) {
    const user = await app.signUp(name);
    const create = async (path, key, body) => {
      const res = await user.as('POST', path, body);
      assert.equal(res.status, 201, res.text);
      return res.data[key];
    };
    return {
      ...user,
      addBill: (extra) => create('/bills', 'bill', sampleBill(extra)),
      addDocument: (extra) => create('/documents', 'document', sampleDocument(extra)),
      addSubscription: (extra) =>
        create('/subscriptions', 'subscription', sampleSubscription(extra)),
      addTask: (extra) => create('/tasks', 'task', sampleTask(extra)),
      addAppointment: (extra) =>
        create('/appointments', 'appointment', sampleAppointment(extra)),
      async reminders(query = '') {
        return (await user.as('GET', `/reminders${query}`)).data;
      },
      async attention(query = '') {
        return (await user.as('GET', `/reminders/attention${query}`)).data;
      },
      async snoozes() {
        return (await user.as('GET', '/reminders/snoozes')).data.snoozes;
      },
      snooze: (reminderId, days) => user.as('PUT', `/reminders/snoozes/${reminderId}`, { days }),
      unsnooze: (reminderId) => user.as('DELETE', `/reminders/snoozes/${reminderId}`),
    };
  }

  return { ...app, signUp };
}

// The ids of the reminders in a list.
export const ids = (list) => list.map((reminder) => reminder.id);
