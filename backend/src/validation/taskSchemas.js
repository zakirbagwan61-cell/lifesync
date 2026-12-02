// Input rules for tasks, matching the frontend's task form.
import { z } from 'zod';
import { oneOf, requiredDate, requiredText } from './fields.js';

export const TASK_PRIORITIES = ['High', 'Medium', 'Low'];
// "pending" means every unfinished task, including overdue ones.
export const TASK_STATUS_FILTERS = ['pending', 'overdue', 'completed'];

const title = requiredText('Task', 100);
const priority = oneOf('Priority', TASK_PRIORITIES);
const deadline = requiredDate('Deadline');

// completed, completedAt and the owner are set by the server, so strictObject rejects them.
export const createTaskBody = z.strictObject({ title, priority, deadline });

export const updateTaskBody = z
  .strictObject({
    title: title.optional(),
    priority: priority.optional(),
    deadline: deadline.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

// Completing and reopening take no input at all.
export const emptyBody = z.strictObject({});

export const taskParams = z.strictObject({ id: z.string().min(1).max(100, 'Task id is too long') });

export const taskListQuery = z.strictObject({
  status: oneOf('Status', TASK_STATUS_FILTERS).optional(),
  priority: priority.optional(),
});
