import { z } from 'zod';

const criteriaGroupSchema = z.object({
  description: z.string().max(500).optional().default(''),
  inclusionCriteria: z.array(z.string().max(2000)).max(100).optional().default([]),
  exclusionCriteria: z.array(z.string().max(2000)).max(100).optional().default([]),
});

export const processIdSchema = z.object({
  params: z.object({
    processId: z.string().min(1),
  }),
});

export const saveSelectionCriteriaSchema = z.object({
  body: z.object({
    studySelectionProcessId: z.string().min(1),
    rawJson: z.string().max(200_000).optional().default('{}'),
    criteriaGroups: z.array(criteriaGroupSchema).max(100).min(1),
  }),
});
