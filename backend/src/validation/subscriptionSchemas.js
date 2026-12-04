// Input rules for subscriptions, matching the frontend's subscription form.
import { z } from 'zod';
import { flag, money, oneOf, requiredDate, requiredText } from './fields.js';
import { paginationFields } from './paginationFields.js';

export const SUBSCRIPTION_CYCLES = ['Monthly', 'Yearly'];

const name = requiredText('Service name', 60);
const cost = money('Cost');
const cycle = oneOf('Billing cycle', SUBSCRIPTION_CYCLES);
const nextRenewal = requiredDate('Next renewal date');
const autoRenew = flag('Auto-renew');

// The owner and the record's own ID and timestamps are set by the server, so strictObject rejects them.
export const createSubscriptionBody = z.strictObject({
  name,
  cost,
  cycle,
  nextRenewal,
  autoRenew: autoRenew.default(false),
});

export const updateSubscriptionBody = z
  .strictObject({
    name: name.optional(),
    cost: cost.optional(),
    cycle: cycle.optional(),
    nextRenewal: nextRenewal.optional(),
    autoRenew: autoRenew.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const subscriptionParams = z.strictObject({
  id: z.string().min(1).max(100, 'Subscription id is too long'),
});

export const subscriptionListQuery = z.strictObject({
  cycle: cycle.optional(),
  ...paginationFields,
});
