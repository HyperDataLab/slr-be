import { z } from 'zod';

export const assignReviewersSchema = z.object({
  body: z.object({
    paperIds: z.array(z.string().min(1)).min(1),
    reviewerIds: z.array(z.string().min(1)).length(2),
    phase: z.union([
      z.coerce.number().int().min(1).max(2),
      z.enum(['SCREENING_TITLE_ABSTRACT', 'SCREENING_FULL_TEXT', 'QUALITY_ASSESSMENT', 'DATA_EXTRACTION']),
    ]),
  }),
});
