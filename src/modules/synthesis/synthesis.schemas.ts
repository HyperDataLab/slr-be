import { z } from 'zod';
import { FINDING_STATUSES, SYNTHESIS_TYPES } from './synthesis.types.js';

const optionalText = z.string().nullish();

const themeFields = {
  name: z.string().trim().min(1),
  description: optionalText,
  colorCode: optionalText,
  researchQuestionId: optionalText,
};

export const createThemeSchema = z.object({
  body: z.object(themeFields),
});

export const updateThemeSchema = z.object({
  body: z.object(themeFields).partial(),
});

export const addEvidenceSchema = z.object({
  body: z.object({
    extractedDataValueId: z.string().min(1),
    notes: optionalText,
  }),
});

export const saveFindingSchema = z.object({
  body: z.object({
    answerText: z.string(),
    status: z.enum(FINDING_STATUSES),
  }),
});

export const upsertStrategySchema = z.object({
  body: z.object({
    synthesisStrategyId: optionalText,
    /** Sent by the process-centric endpoint, which names the project by its process id. */
    synthesisProcessId: z.string().min(1).optional(),
    synthesisType: z.enum(SYNTHESIS_TYPES),
    description: z.string().trim().min(1),
    targetResearchQuestionIds: z.array(z.string().min(1)).default([]),
    dataGroupingPlan: optionalText,
    sensitivityAnalysisPlan: optionalText,
  }),
});
