// Input rules for the activity history.
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../services/activityService.js';
import { oneOf } from './fields.js';

export const activityListQuery = z.strictObject({
  type: oneOf('Type', ACTIVITY_TYPES).optional(),
});
