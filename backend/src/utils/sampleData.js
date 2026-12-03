// The sample records the frontend starts with, in the shape the backend stores them. Dates are
// relative to the user's today, so the demo always looks current. The document numbers are fake.
import { addDays } from './dates.js';

export function buildSampleData(today) {
  const day = (offset) => addDays(today, offset);

  const bill = (title, category, amount, due, recurring, paidOffset) => ({
    title,
    category,
    amount,
    dueDate: day(due),
    recurring,
    status: paidOffset === undefined ? 'pending' : 'paid',
    paidAt: paidOffset === undefined ? null : day(paidOffset),
    generatedFromId: null,
  });
  const document = (type, number, issueDate, expiryDate, notes = '') => ({
    type,
    holder: 'Your Name',
    number,
    issueDate,
    expiryDate,
    notes,
  });
  const subscription = (name, cost, cycle, renews, autoRenew) => ({
    name,
    cost,
    cycle,
    nextRenewal: day(renews),
    autoRenew,
  });
  const task = (title, priority, due, completedOffset) => ({
    title,
    priority,
    deadline: day(due),
    completed: completedOffset !== undefined,
    completedAt: completedOffset === undefined ? null : day(completedOffset),
  });
  const appointment = (title, offset, time, location, completed = false) => ({
    title,
    date: day(offset),
    time,
    location,
    completed,
  });

  return {
    bills: [
      bill('Electricity bill', 'Electricity', 1850, 3, true),
      bill('Mobile recharge', 'Mobile', 399, -2, true),
      bill('Broadband', 'Internet', 999, 12, true),
      bill('House rent', 'Rent', 15000, 20, true),
      bill('Water bill', 'Other', 320, -20, false, -21),
    ],
    documents: [
      document('Aadhaar', 'XXXX XXXX 1234', '2018-05-10', ''),
      document('PAN', 'ABCDE1234F', '2017-03-02', ''),
      document('Passport', 'P1234567', '2021-08-15', day(400), 'Renew 6 months before expiry'),
      document('Driving Licence', 'DL-0420110012345', '2016-01-20', day(45)),
      document('Insurance', 'POL-998877', '2025-01-01', day(-10), 'Health insurance'),
    ],
    subscriptions: [
      subscription('Netflix', 649, 'Monthly', 5, true),
      subscription('Spotify', 119, 'Monthly', 14, true),
      subscription('YouTube Premium', 1290, 'Yearly', 120, true),
      subscription('Amazon Prime', 1499, 'Yearly', 200, false),
    ],
    tasks: [
      task('Call insurance agent', 'High', -1),
      task('Pay school fees', 'High', 1),
      task('Buy groceries', 'Medium', 0),
      task('Renew library card', 'Low', 7),
      task('Submit tax documents', 'High', -5, -6),
    ],
    appointments: [
      appointment('Team meeting', 0, '15:00', 'Google Meet'),
      appointment('Dentist check-up', 2, '10:30', 'Smile Dental Clinic'),
      appointment('Car service', 9, '09:00', 'Service centre'),
      appointment('Parent-teacher meeting', -4, '11:00', 'School', true),
    ],
  };
}
