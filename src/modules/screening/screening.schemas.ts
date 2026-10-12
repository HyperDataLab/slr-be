import { z } from 'zod';

export const submitDecisionSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    stage: z.enum(['TITLE_ABSTRACT', 'FULL_TEXT']),
    decision: z.enum(['INCLUDE', 'EXCLUDE', 'UNCERTAIN']),
    exclusionReasonId: z.string().optional(),
    comment: z.string().optional(),
  }).superRefine((value, context) => {
    if (value.decision === 'EXCLUDE' && !value.comment?.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'A reason/comment is required when excluding a paper',
      });
    }
  }),
});

export const resolveConflictSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    stage: z.enum(['TITLE_ABSTRACT', 'FULL_TEXT']),
    finalDecision: z.enum(['INCLUDE', 'EXCLUDE']),
    reason: z.string().optional(),
    exclusionReasonId: z.string().optional(),
  }),
});

