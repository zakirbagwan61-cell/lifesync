// Input rules for bills, matching the frontend's bill form.
import { z } from 'zod';
import { flag, money, oneOf, requiredDate, requiredText } from './fields.js';
import { paginationFields } from './paginationFields.js';

export const BILL_CATEGORIES = ['Electricity', 'Mobile', 'Internet', 'Rent', 'Other'];
// "pending" means every unpaid bill, including overdue ones.
export const BILL_STATUS_FILTERS = ['pending', 'overdue', 'paid'];

const title = requiredText('Bill name', 80);
const category = oneOf('Category', BILL_CATEGORIES);
const amount = money('Amount');
const dueDate = requiredDate('Due date');
const recurring = flag('Repeats every month');

// status, paidAt and the owner are set by the server, so strictObject rejects them.
export const createBillBody = z.strictObject({
  title,
  category,
  amount,
  dueDate,
  recurring: recurring.default(false),
});

export const updateBillBody = z
  .strictObject({
    title: title.optional(),
    category: category.optional(),
    amount: amount.optional(),
    dueDate: dueDate.optional(),
    recurring: recurring.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const billParams = z.strictObject({ id: z.string().min(1).max(100, 'Bill id is too long') });

export const billListQuery = z.strictObject({
  status: oneOf('Status', BILL_STATUS_FILTERS).optional(),
  category: category.optional(),
  ...paginationFields,
});

export const billHistoryQuery = z.strictObject({
  category: category.optional(),
  ...paginationFields,
});
