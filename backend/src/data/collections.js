// Every kind of record that belongs to one user. Deleting an account removes the user's records from
// each of these. The accounts themselves ("users") have no owner and are stored separately.
export const COLLECTIONS = [
  'bills',
  'documents',
  'subscriptions',
  'tasks',
  'appointments',
  'activity',
  'snoozes',
];
