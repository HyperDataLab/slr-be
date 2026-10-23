import { z } from 'zod';

export const MAX_CHECKLISTS_PER_STRATEGY = 10;
export const MAX_CRITERIA_PER_CHECKLIST = 50;

// The frontend sends `null` for records that do not exist yet.
const optionalId = z.string().trim().min(1).nullish();

const questionSchema = z.string().trim().min(1).max(1000);
const criterionDescriptionSchema = z.string().trim().max(2000).optional();
const weightSchema = z.number().gt(0).max(10).default(1);

export const upsertQualityStrategySchema = z.object({
  body: z.object({
    qaStrategyId: optionalId,
    qualityAssessmentProcessId: z.string().trim().min(1),
    description: z.string().trim().max(500).default(''),
    // Checklists are managed through `/checklists/bulk`; anything sent here is ignored.
    checklists: z.array(z.unknown()).optional(),
  }),
});

export const bulkQualityChecklistsSchema = z.object({
  body: z.array(
    z.object({
      checklistId: optionalId,
      qaStrategyId: z.string().trim().min(1),
      name: z.string().trim().min(1).max(200),
      // Criteria are managed through `/criteria/bulk`; anything sent here is ignored.
      criteria: z.array(z.unknown()).optional(),
    }),
  ).min(1).max(MAX_CHECKLISTS_PER_STRATEGY),
});

export const bulkQualityCriteriaSchema = z.object({
  body: z.array(
    z.object({
      criterionId: optionalId,
      checklistId: z.string().trim().min(1),
      question: questionSchema,
      description: criterionDescriptionSchema,
      weight: weightSchema,
    }),
  ).min(1).max(MAX_CRITERIA_PER_CHECKLIST),
});

export const assignQualityPapersSchema = z.object({
  body: z.object({
    qualityAssessmentProcessId: z.string().trim().min(1),
    userIds: z.array(z.string().trim().min(1)).min(1).max(20),
    paperIds: z.array(z.string().trim().min(1)).min(1).max(200),
  }),
});

/** Project-scoped shortcut: configure the single strategy with one default checklist in one call. */
export const createQualityTemplateSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(500).optional(),
    criteria: z.array(
      z.object({
        question: questionSchema,
        description: criterionDescriptionSchema,
        weight: weightSchema,
      }),
    ).min(1).max(MAX_CRITERIA_PER_CHECKLIST),
  }),
});

// Wire value of an answer: 0 = Yes, 1 = No, 2 = Unclear (the frontend contract). Points are derived on the server.
const scoreValueSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const notesSchema = z.string().trim().max(2000).nullish();
const commentSchema = z.string().trim().max(2000).nullish();
const highlightSchema = z.string().max(5000).nullish();
const sourceHashSchema = z.string().regex(/^[a-f0-9]{64}$/, 'must be a lowercase SHA-256 hash');
const offsetSchema = z.number().int().nonnegative();

/** Exact source evidence used by agent-assisted QA. Coordinates remain UI-only compatibility metadata. */
export const qualityEvidenceSchema = z.object({
  criterionId: z.string().trim().min(1),
  quote: z.string().trim().min(1).max(10000),
  sourceAssetId: z.string().trim().min(1),
  sourceRevision: z.string().trim().min(1),
  sourceHash: sourceHashSchema,
  startOffset: offsetSchema.optional(),
  endOffset: offsetSchema.optional(),
  quoteHash: sourceHashSchema,
  pdfPage: z.number().int().positive().optional(),
  section: z.string().trim().max(500).optional(),
}).superRefine((value, context) => {
  const hasStart = value.startOffset !== undefined;
  const hasEnd = value.endOffset !== undefined;
  if (hasStart !== hasEnd) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['startOffset'], message: 'startOffset and endOffset must be provided together' });
  }
  if (hasStart && hasEnd && value.endOffset! <= value.startOffset!) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['endOffset'], message: 'endOffset must be greater than startOffset' });
  }
});

const evidenceSchema = z.array(qualityEvidenceSchema).min(1).max(20).nullish();

const decisionItemSchema = z.object({
  qualityCriterionId: z.string().trim().min(1),
  value: scoreValueSchema,
  comment: commentSchema,
  pdfHighlightCoordinates: highlightSchema,
  evidence: evidenceSchema,
});

const decisionItemsSchema = z.array(decisionItemSchema).min(1).max(MAX_CRITERIA_PER_CHECKLIST * MAX_CHECKLISTS_PER_STRATEGY);

export const createQualityDecisionSchema = z.object({
  body: z.object({
    paperId: z.string().trim().min(1),
    qualityAssessmentProcessId: z.string().trim().min(1),
    notes: notesSchema,
    decisionItems: decisionItemsSchema,
  }),
});

export const updateQualityDecisionSchema = z.object({
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    notes: notesSchema,
    // The id of an item is ignored: scores are keyed by criterion.
    decisionItems: z.array(decisionItemSchema.extend({ id: z.string().nullish() })).min(1)
      .max(MAX_CRITERIA_PER_CHECKLIST * MAX_CHECKLISTS_PER_STRATEGY),
  }),
});

// 1 = high quality, 0 = low quality. `finalScore` sent by the client is accepted but recomputed by the server.
const finalDecisionSchema = z.union([z.literal(0), z.literal(1)]);
const resolutionNotesSchema = z.string().trim().max(2000).nullish();

export const createQualityResolutionSchema = z.object({
  body: z.object({
    qualityAssessmentProcessId: z.string().trim().min(1),
    paperId: z.string().trim().min(1),
    finalDecision: finalDecisionSchema,
    finalScore: z.number().optional(),
    resolutionNotes: resolutionNotesSchema,
  }),
});

export const updateQualityResolutionSchema = z.object({
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    finalDecision: finalDecisionSchema,
    finalScore: z.number().optional(),
    resolutionNotes: resolutionNotesSchema,
  }),
});

export const autoResolveQualitySchema = z.object({
  body: z.object({
    qualityAssessmentProcessId: z.string().trim().min(1),
    score: z.number().min(0).max(1000).nullish(),
    percentage: z.number().min(0).max(100).nullish(),
  }).refine((body) => (body.score != null) !== (body.percentage != null), {
    message: 'Provide either score or percentage',
  }),
});

/** Project-scoped upsert used by `POST /projects/:id/quality/papers/:paperId`. */
export const submitQualityAssessmentSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    paperId: z.string().min(1),
  }),
  body: z.object({
    notes: notesSchema,
    decisionItems: decisionItemsSchema,
  }),
});

const templateCriterionSchema = z.object({
  question: questionSchema,
  description: criterionDescriptionSchema,
  weight: weightSchema,
});

const templateFields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).default(''),
  // Citation or link for the question set; empty means "not documented".
  source: z.string().trim().max(500).nullish(),
  criteria: z.array(templateCriterionSchema).min(1).max(MAX_CRITERIA_PER_CHECKLIST),
};

export const createCriteriaTemplateSchema = z.object({
  body: z.object({
    ...templateFields,
    scope: z.enum(['SYSTEM', 'USER']).default('USER'),
  }),
});

export const updateCriteriaTemplateSchema = z.object({
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object(templateFields),
});
