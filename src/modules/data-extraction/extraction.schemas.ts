import { z } from 'zod';
import type {
  ExtractionField,
  ExtractionFieldType,
  ExtractionSection,
  ExtractionTemplateInput,
} from './extraction.types.js';

const nullableIdSchema = z.string().trim().min(1).nullable().optional();
const fieldTypeSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);

const fieldOptionSchema = z.object({
  optionId: nullableIdSchema,
  fieldId: nullableIdSchema,
  value: z.string(),
  displayOrder: z.number().int().min(1),
});

const matrixColumnSchema = z.object({
  columnId: nullableIdSchema,
  name: z.string().trim().min(1),
  orderIndex: z.number().int().min(1),
});

const fieldSchema: z.ZodType<ExtractionField, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  fieldId: nullableIdSchema,
  templateId: nullableIdSchema,
  sectionId: nullableIdSchema,
  parentFieldId: nullableIdSchema,
  name: z.string().trim().min(1),
  instruction: z.string().nullable().optional(),
  fieldType: fieldTypeSchema as z.ZodType<ExtractionFieldType>,
  isRequired: z.boolean().default(false),
  orderIndex: z.number().int().min(1),
  options: z.array(fieldOptionSchema).default([]),
  subFields: z.array(fieldSchema).default([]),
}));

const sectionSchema: z.ZodType<ExtractionSection, z.ZodTypeDef, unknown> = z.object({
  sectionId: nullableIdSchema,
  templateId: nullableIdSchema,
  name: z.string().trim().min(1),
  orderIndex: z.number().int().min(1),
  sectionType: z.union([z.literal(0), z.literal(1)]),
  isPicoc: z.boolean().optional(),
  linkedResearchQuestionId: nullableIdSchema,
  fields: z.array(fieldSchema).default([]),
  matrixColumns: z.array(matrixColumnSchema).optional(),
});

const templateInputBaseSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  sections: z.array(sectionSchema).optional(),
  fields: z.array(fieldSchema).optional(),
});

function validateTemplateContent(
  template: { sections?: ExtractionSection[]; fields?: ExtractionField[] },
  context: z.RefinementCtx,
): void {
  if (!template.sections?.length && !template.fields?.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Template must contain sections or fields',
      path: ['sections'],
    });
  }
}

export const extractionTemplateInputSchema: z.ZodType<ExtractionTemplateInput, z.ZodTypeDef, unknown> =
  templateInputBaseSchema.superRefine(validateTemplateContent);

const projectParamsSchema = z.object({
  projectId: z.string().trim().min(1),
});

export const createExtractionTemplateSchema = z.object({
  params: projectParamsSchema,
  body: extractionTemplateInputSchema,
});

export const updateExtractionTemplateSchema = z.object({
  params: projectParamsSchema.extend({ templateId: z.string().trim().min(1) }),
  body: templateInputBaseSchema.extend({
    expectedVersion: z.number().int().min(1),
  }).superRefine(validateTemplateContent),
});
export const templateIdParamsSchema = z.object({
  params: projectParamsSchema.extend({ templateId: z.string().trim().min(1) }),
});

export const cloneExtractionTemplateSchema = z.object({
  params: projectParamsSchema.extend({ templateId: z.string().trim().min(1) }),
  body: z.object({ name: z.string().trim().min(1) }),
});

export const assignExtractionPaperSchema = z.object({
  params: projectParamsSchema.extend({ paperId: z.string().trim().min(1) }),
  body: z.object({
    reviewerIds: z.tuple([z.string().trim().min(1), z.string().trim().min(1)])
      .refine(([first, second]) => first !== second, 'Reviewers must be distinct'),
    templateId: z.string().trim().min(1),
  }),
});

export const listExtractionPapersSchema = z.object({
  params: projectParamsSchema,
  query: z.object({
    pageNumber: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().optional(),
  }),
});

export const reviewerExtractionParamsSchema = z.object({
  params: projectParamsSchema.extend({ paperId: z.string().trim().min(1) }),
});

export const promoteAgentProposalSchema = z.object({
  params: projectParamsSchema.extend({
    paperId: z.string().trim().min(1),
    proposalId: z.string().trim().min(1),
  }),
});

export const submitExtractionRecordSchema = z.object({
  params: projectParamsSchema.extend({ paperId: z.string().trim().min(1) }),
  body: z.object({
    templateId: z.string().optional(),
    values: z.record(z.unknown()),
  }),
});

const workflowPaperParamsSchema = projectParamsSchema.extend({ paperId: z.string().trim().min(1) });
const extractionValueMapSchema = z.record(z.unknown());

const extractionEvidenceSchema = z.object({
  fieldId: z.string().trim().min(1),
  sourceAssetId: z.string().trim().min(1),
  sourceRevision: z.string().trim().min(1),
  sourceHash: z.string().trim().min(1),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
  quote: z.string().min(1),
  quoteHash: z.string().trim().min(1),
  section: z.string().optional(),
  paragraph: z.number().int().min(0).optional(),
  pdfPage: z.number().int().min(1).optional(),
}).strict();

export const saveReviewerDraftSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({
    templateVersion: z.number().int().min(1),
    values: extractionValueMapSchema,
    evidence: z.array(extractionEvidenceSchema).optional(),
    expectedVersion: z.number().int().min(0),
  }).strict(),
});

export const submitReviewerRecordSchema = saveReviewerDraftSchema;

export const extractionAiDraftSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({ fieldIds: z.array(z.string().trim().min(1)).optional() }).strict(),
});

export const extractionAiFieldDraftSchema = z.object({
  params: workflowPaperParamsSchema.extend({ fieldId: z.string().trim().min(1) }),
  body: z.object({}).strict(),
});

export const checkConsensusSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({ submissionVersions: z.record(z.number().int().min(1)) }).strict(),
});

const extractionFindingSchema = z.object({
  findingId: z.string().trim().min(1),
  fieldId: z.string().trim().min(1),
  kind: z.enum(['VALUE_DISAGREEMENT', 'MISSING_REQUIRED', 'AI_SUGGESTION']),
  status: z.enum(['PENDING', 'RESOLVED', 'DISMISSED']),
  reviewer1Value: z.unknown().optional(),
  reviewer2Value: z.unknown().optional(),
  proposedValue: z.unknown().optional(),
  resolution: z.unknown().optional(),
  reason: z.string().optional(),
}).strict();

export const saveConsensusDraftSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({
    expectedVersion: z.number().int().min(0),
    values: extractionValueMapSchema,
    findings: z.array(extractionFindingSchema),
  }).strict(),
});

export const finalizeConsensusSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({ expectedVersion: z.number().int().min(1) }).strict(),
});

export const reopenExtractionSchema = z.object({
  params: workflowPaperParamsSchema,
  body: z.object({
    target: z.enum(['reviewer1', 'reviewer2', 'both']),
    reason: z.string().trim().min(1).max(2000),
    expectedVersion: z.number().int().min(1),
  }).strict(),
});

export const phaseTransitionSchema = z.object({
  params: projectParamsSchema,
  body: z.object({ expectedVersion: z.number().int().min(0).optional() }).strict().default({}),
});

export const extractionCommentParamsSchema = z.object({
  params: workflowPaperParamsSchema.extend({ fieldId: z.string().trim().min(1) }),
});

export const extractionCommentSchema = z.object({
  params: workflowPaperParamsSchema.extend({ fieldId: z.string().trim().min(1) }),
  body: z.object({
    text: z.string().trim().min(1).max(5000),
    expectedVersion: z.number().int().min(0),
  }).strict(),
});

export const extractionGridCellSchema = z.object({
  params: projectParamsSchema,
  body: z.object({
    paperId: z.string().trim().min(1),
    fieldId: z.string().trim().min(1),
    columnId: z.string().trim().min(1).optional(),
    row: z.number().int().min(0).optional(),
    value: z.unknown(),
    expectedVersion: z.number().int().min(1),
  }).strict(),
});

export const extractionGridQuerySchema = z.object({ params: projectParamsSchema });
export const extractionDashboardQuerySchema = z.object({
  params: projectParamsSchema,
  query: z.object({
    pageNumber: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().optional(),
  }),
});
export const extractionExportQuerySchema = z.object({
  params: projectParamsSchema,
  query: z.object({
    format: z.enum(['json', 'markdown', 'csv']),
    search: z.string().trim().optional(),
  }),
});
export const extractionPreviewQuerySchema = z.object({
  params: projectParamsSchema,
  query: z.object({ search: z.string().trim().optional() }),
});
export const extractionAuditQuerySchema = z.object({
  params: projectParamsSchema,
  query: z.object({
    paperId: z.string().trim().min(1).optional(),
    fieldId: z.string().trim().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }),
});
