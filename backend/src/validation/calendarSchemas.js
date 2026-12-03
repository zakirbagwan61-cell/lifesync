// Input rules for the calendar: a range of dates, both ends included.
import { z } from 'zod';
import { daysBetween, parseDateOnly } from '../utils/dates.js';
import { requiredDate } from './fields.js';

// Enough for a month view that shows six whole weeks, with room to spare.
export const CALENDAR_MAX_DAYS = 62;

export const calendarQuery = z
  .strictObject({ from: requiredDate('From date'), to: requiredDate('To date') })
  .superRefine(({ from, to }, context) => {
    // The two dates can only be compared when both are real.
    if (!parseDateOnly(from) || !parseDateOnly(to)) return;

    const report = (message) => context.addIssue({ code: 'custom', path: ['to'], message });
    if (to < from) report('To date cannot be earlier than the from date');
    else if (daysBetween(from, to) + 1 > CALENDAR_MAX_DAYS) {
      report(`The range cannot be longer than ${CALENDAR_MAX_DAYS} days`);
    }
  });
