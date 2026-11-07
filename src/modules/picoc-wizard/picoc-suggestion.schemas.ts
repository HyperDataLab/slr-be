import { z } from 'zod';
import { PICOC_COMPONENTS, REVIEW_TYPES, type PicocComponent } from './picoc-wizard-state.schemas.js';

const term = z.string().trim().min(1).max(300);
const terms = z.array(term).max(50).default([]);

export const picocSuggestionContextSchema = z.object({
    topic: z.string().trim().min(1).max(200),
    description: z.string().max(4000).default(''),
    reviewType: z.enum(REVIEW_TYPES).nullable().default(null),
    researchField: z.object({
      topic: term,
    topicId: z.string().regex(/^https:\/\/openalex\.org\/T\d+$/).optional(),
      subfield: term.optional(),
      field: term.optional(),
      domain: term.optional(),
    }).strict().nullable().default(null),
    keywords: z.array(z.object({ label: term, origin: z.enum(['openalex', 'user']) }).strict()).max(100).default([]),
    // Labels the user has selected in each component so far.
    confirmed: z.object({
      population: terms,
      intervention: terms,
      comparison: terms,
      outcome: terms,
      context: terms,
    }).strict().default({ population: [], intervention: [], comparison: [], outcome: [], context: [] }),
  }).strict();

export const picocSuggestionRequestSchema = z.object({
  component: z.enum(PICOC_COMPONENTS),
  // refresh: first load or after an earlier step changed; more: "Show more suggestions".
  mode: z.enum(['refresh', 'more']).default('refresh'),
  context: picocSuggestionContextSchema,
  // Labels already shown for this component; "more" must not repeat them.
  exclude: z.array(term).max(200).default([]),
  // Current choices in the requested component, used to flag selections needing review.
  currentSelections: z.array(z.object({
    id: z.string().min(1).max(128),
    label: term,
    synonyms: z.array(term).max(20).default([]),
    origin: z.enum(['openalex', 'ai', 'storage', 'default', 'user']),
  }).strict()).max(50).default([]),
}).strict();

export const picocSuggestionBatchRequestSchema = z.object({
  context: picocSuggestionContextSchema,
}).strict();

const batchTerms = z.array(z.string().trim().min(2).max(100)).max(3).default([]);
export const llmSuggestionBatchSchema = z.object({
  components: z.object({
    context: batchTerms,
    population: batchTerms,
    intervention: batchTerms,
    outcome: batchTerms,
    comparison: batchTerms,
  }).strict(),
}).strict();

export type PicocSuggestionRequest = z.infer<typeof picocSuggestionRequestSchema>;

/** Shape requested from the LLM; anything else is dropped item by item. */
export const llmSuggestionItemSchema = z.object({
  label: z.string().trim().min(2).max(120),
  synonyms: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  rationale: z.string().trim().min(1).max(400),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
});

export const llmSuggestionResponseSchema = z.object({
  suggestions: z.array(z.unknown()).max(30),
});

/** PRD §8.2 recommendation item. `confidence` is a coarse label for ordering, never a percentage. */
export interface PicocSuggestion {
  conceptId: string;
  label: string;
  component: PicocComponent;
  synonyms: string[];
  rationale: string;
  sourceType: 'ai' | 'openalex' | 'storage' | 'default';
  evidenceRefs: never[];
  selectionStatus: 'suggested';
  confidence: 'high' | 'medium' | 'low';
}

export type PicocSuggestionContext = z.infer<typeof picocSuggestionContextSchema>;
export type PicocSuggestionBatchResponse = {
  components: Record<PicocComponent, Omit<PicocSuggestionResponse, 'component'>>;
  cached: boolean;
};

export interface PicocSuggestionResponse {
  component: PicocComponent;
  source: 'ai' | 'openalex_fallback' | 'storage_fallback' | 'default_fallback';
  fallbackReason: string | null;
  suggestions: PicocSuggestion[];
  /** IDs of non-custom selections that no longer appear in refreshed suggestions (T-08). */
  selectionsToReview: string[];
  model: string | null;
  promptVersion: string;
}
