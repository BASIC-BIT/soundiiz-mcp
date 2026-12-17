import { z } from 'zod';

export const pageInputs = {
  paginated: z.boolean().optional().describe('Return one page instead of the full collection.'),
  offset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('First row for paginated=true. Default 0.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Page size for paginated=true. Default 50.'),
};

export const coverageNote =
  ' If truncated, reportedTotal is the largest upstream count before filtering, or null if unknown.';
