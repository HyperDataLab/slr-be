import { z } from 'zod';

export const updateProtocolSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    researchQuestions: z.array(
      z.object({
        id: z.string(),
        code: z.string().optional(),
        question: z.string().min(1),
        rationale: z.string().optional(),
      })
    ).optional(),
    pico: z.object({
      population: z.array(z.string()).default([]),
      intervention: z.array(z.string()).default([]),
      comparison: z.array(z.string()).default([]),
      outcome: z.array(z.string()).default([]),
      context: z.array(z.string()).default([]),
    }).optional(),
    inclusionCriteria: z.array(
      z.object({
        id: z.string(),
        code: z.string().optional(),
        description: z.string().min(1),
      })
    ).optional(),
    exclusionCriteria: z.array(
      z.object({
        id: z.string(),
        code: z.string().optional(),
        description: z.string().min(1),
      })
    ).optional(),
  }),
});
