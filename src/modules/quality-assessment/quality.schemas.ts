import { z } from 'zod';

export const createQualityTemplateSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    name: z.string().min(1),
    criteria: z.array(
      z.object({
        id: z.string(),
        question: z.string().min(1),
        description: z.string().optional(),
        maxScore: z.number().default(1),
        weight: z.number().default(1),
      })
    ).min(1),
  }),
});

export const submitQualityAssessmentSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    templateId: z.string().optional(),
    scores: z.record(
      z.object({
        score: z.number(),
        comment: z.string().optional(),
      })
    ),
    totalScore: z.number(),
  }),
});

export const resolveQualityConsensusSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    scores: z.record(z.object({ score: z.number(), comment: z.string().optional() })),
    totalScore: z.number(),
    comment: z.string().optional(),
  }),
});
