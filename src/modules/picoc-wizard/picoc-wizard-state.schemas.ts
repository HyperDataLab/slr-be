import { z } from 'zod';

/** Storage/display order is P–I–C–O–C; the wizard asks C→P→I→O→C (see WIZARD_STEPS). */
export const PICOC_COMPONENTS = ['population', 'intervention', 'comparison', 'outcome', 'context'] as const;
export const WIZARD_STEPS = ['intent', 'field', 'context', 'population', 'intervention', 'outcome', 'comparison', 'review'] as const;
export const REVIEW_TYPES = ['mapping', 'comparative', 'exploratory'] as const;
export const PICOC_ORIGINS = ['openalex', 'ai', 'storage', 'default', 'user'] as const;
export const PICOC_ITEM_STATUSES = ['selected', 'unsure'] as const;

export type PicocComponent = typeof PICOC_COMPONENTS[number];
export type WizardStep = typeof WIZARD_STEPS[number];

const MAX_ITEMS_PER_COMPONENT = 50;
const MAX_KEYWORDS = 100;

const label = z.string().trim().min(1).max(300);
const actorStamp = z.string().max(128);
const isoTimestamp = z.string().datetime();

// OpenAlex canonical IDs: topics are https://openalex.org/T123, the other levels use typed paths.
const topicId = z.string().regex(/^https:\/\/openalex\.org\/T\d+$/, 'Must be a canonical OpenAlex topic ID');
const taxonId = (path: 'domains' | 'fields' | 'subfields') =>
  z.string().regex(new RegExp(`^https://openalex\\.org/${path}/\\d+$`), `Must be a canonical OpenAlex ${path} ID`);
const taxon = <T extends z.ZodTypeAny>(id: T) => z.object({ id, label }).strict();

export const picocItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  label,
  synonyms: z.array(label).max(20).default([]),
  origin: z.enum(PICOC_ORIGINS),
  rationale: z.string().max(1000).optional(),
  status: z.enum(PICOC_ITEM_STATUSES),
  // Set when an earlier step changed and this selection no longer appears in refreshed suggestions.
  needsReview: z.boolean().default(false),
  // Server-stamped; values sent by clients are ignored.
  selectedBy: actorStamp.optional(),
  selectedAt: isoTimestamp.optional(),
}).strict();

export const researchFieldSchema = z.object({
  topic: taxon(topicId),
  subfield: taxon(taxonId('subfields')).optional(),
  field: taxon(taxonId('fields')).optional(),
  domain: taxon(taxonId('domains')).optional(),
  source: z.enum(['openalex_suggestion', 'manual_browse']),
  classifierVersion: z.string().max(20).nullable(),
  // Title/abstract that produced an OpenAlex suggestion; deleted with the project.
  inputSnapshot: z.object({ title: z.string().max(4000), abstract: z.string().max(4000) }).strict().optional(),
  confirmedBy: actorStamp.optional(),
  confirmedAt: isoTimestamp.optional(),
}).strict().superRefine((value, context) => {
  if (value.source === 'openalex_suggestion' && !value.classifierVersion) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['classifierVersion'], message: 'OpenAlex suggestions must record the classifier version' });
  }
});

export const picocKeywordSchema = z.object({
  id: z.string().max(500).optional(),
  label,
  origin: z.enum(['openalex', 'user']),
  kept: z.boolean(),
}).strict();

const componentItems = z.array(picocItemSchema).max(MAX_ITEMS_PER_COMPONENT);

/** The client-editable part of the wizard. Server-owned fields are added in the stored record. */
export const picocWizardDraftSchema = z.object({
  reviewType: z.enum(REVIEW_TYPES).nullable(),
  currentStep: z.enum(WIZARD_STEPS),
  intent: z.object({
    topic: z.string().max(200),
    description: z.string().max(4000),
  }).strict(),
  researchField: researchFieldSchema.nullable(),
  keywords: z.array(picocKeywordSchema).max(MAX_KEYWORDS),
  picoc: z.object({
    population: componentItems,
    intervention: componentItems,
    comparison: componentItems,
    outcome: componentItems,
    context: componentItems,
  }).strict(),
  comparisonNotApplicable: z.object({
    reason: z.string().trim().min(1, 'A reason is required when Comparison is N/A').max(1000),
    setBy: actorStamp.optional(),
    setAt: isoTimestamp.optional(),
  }).strict().nullable(),
}).strict().superRefine((value, context) => {
  for (const component of PICOC_COMPONENTS) {
    const ids = new Set<string>();
    const labels = new Set<string>();
    value.picoc[component].forEach((item, index) => {
      const normalizedLabel = item.label.toLocaleLowerCase();
      if (ids.has(item.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['picoc', component, index, 'id'], message: 'Duplicate item ID' });
      }
      if (labels.has(normalizedLabel)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['picoc', component, index, 'label'], message: 'Duplicate term in the same component' });
      }
      ids.add(item.id);
      labels.add(normalizedLabel);
    });
  }
  if (value.comparisonNotApplicable && value.picoc.comparison.some((item) => item.status === 'selected')) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['comparisonNotApplicable'],
      message: 'Comparison cannot be N/A while comparator terms are selected',
    });
  }
});

export const picocWizardSaveRequestSchema = z.object({
  // 0 creates the first revision; any other value must match the stored revision.
  expectedRevision: z.number().int().min(0),
  state: picocWizardDraftSchema,
}).strict();

export type PicocItem = z.infer<typeof picocItemSchema>;
export type ResearchField = z.infer<typeof researchFieldSchema>;
export type PicocWizardDraft = z.infer<typeof picocWizardDraftSchema>;
export type PicocWizardSaveRequest = z.infer<typeof picocWizardSaveRequestSchema>;

export const GATE_STATUSES = ['passed', 'needs_review', 'blocked', 'not_run'] as const;
export type GateStatus = typeof GATE_STATUSES[number];

export interface QualityGateResult {
  gateId: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7';
  name: string;
  status: GateStatus;
  reason: string;
  remediation: { step: WizardStep; action: string } | null;
}

export interface PicocWizardRecord extends PicocWizardDraft {
  schemaVersion: 2;
  revision: number;
  status: 'draft';
  initializedFrom: 'empty' | 'legacy' | 'wizard';
  qualityGate: QualityGateResult[];
  qualityGateEvaluatedAt: string;
  createdAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const DECISION_ACTIONS = [
  'item_selected',
  'item_marked_unsure',
  'item_deselected',
  'item_edited',
  'custom_item_added',
  'field_confirmed',
  'field_changed',
  'field_cleared',
  'comparison_na_set',
  'comparison_na_cleared',
  'review_type_changed',
  'research_intent_changed',
  'keyword_kept',
  'keyword_removed',
  'custom_keyword_added',
] as const;

export interface DecisionEvent {
  action: typeof DECISION_ACTIONS[number];
  component: PicocComponent | null;
  actorId: string;
  at: string;
  source: 'openalex' | 'ai' | 'storage' | 'default' | 'user';
  before: unknown;
  after: unknown;
  reason: string | null;
  revision: number;
}

export function emptyPicocWizardDraft(): PicocWizardDraft {
  return {
    reviewType: null,
    currentStep: 'intent',
    intent: { topic: '', description: '' },
    researchField: null,
    keywords: [],
    picoc: { population: [], intervention: [], comparison: [], outcome: [], context: [] },
    comparisonNotApplicable: null,
  };
}
