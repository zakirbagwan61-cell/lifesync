// The dashboard takes no input: any query field is rejected.
import { z } from 'zod';

export const dashboardQuery = z.strictObject({});
