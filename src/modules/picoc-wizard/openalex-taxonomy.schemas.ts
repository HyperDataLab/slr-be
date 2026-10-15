import { z } from 'zod';
import { openAlexTextInputSchema, openAlexTextResultSchema } from './openalex-text.schemas.js';

export const OPENALEX_TAXONOMY_LEVELS = ['domain', 'field', 'subfield', 'topic'] as const;
export const openAlexTaxonomyLevelSchema = z.enum(OPENALEX_TAXONOMY_LEVELS);

const optionalBoundedQueryString = (max: number) => z.preprocess(
  (value) => value === undefined ? undefined : value,
  z.string().trim().min(1).max(max).optional(),
);

export const openAlexTaxonomyQuerySchema = z.object({
  level: openAlexTaxonomyLevelSchema,
  parentId: optionalBoundedQueryString(512),
  search: optionalBoundedQueryString(200),
  cursor: optionalBoundedQueryString(5000),
  limit: z.preprocess((value) => value === undefined ? 25 : value, z.coerce.number().int().min(1).max(100)),
}).strict().superRefine((value, context) => {
  const parentLevel = value.level === 'field'
    ? 'domain'
    : value.level === 'subfield'
      ? 'field'
      : value.level === 'topic'
        ? 'subfield'
        : null;
  if (value.parentId && !parentLevel) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['parentId'], message: 'Domains do not accept a parent ID' });
  }
  if (value.parentId && parentLevel && !isCanonicalTaxonomyId(value.parentId, parentLevel)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['parentId'], message: `parentId must be a canonical OpenAlex ${parentLevel} ID` });
  }
});

export type OpenAlexTaxonomyLevel = z.infer<typeof openAlexTaxonomyLevelSchema>;
export type OpenAlexTaxonomyQuery = z.infer<typeof openAlexTaxonomyQuerySchema>;

const pathByLevel: Record<OpenAlexTaxonomyLevel, string> = {
  domain: 'domains',
  field: 'fields',
  subfield: 'subfields',
  topic: 'topics',
};

export function isCanonicalTaxonomyId(value: string, level: OpenAlexTaxonomyLevel): boolean {
  if (level === 'topic') return /^https:\/\/openalex\.org\/T\d+$/.test(value);
  const escapedPath = pathByLevel[level];
  const match = new RegExp(`^https://openalex\\.org/${escapedPath}/([^/?#]+)$`).exec(value);
  if (!match) return false;
  const id = match[1];
  if (level === 'domain') return /^[1-4]$/.test(id);
  if (level === 'field') return /^\d{1,2}$/.test(id);
  return /^\d{1,4}$/.test(id);
}

export function getOpenAlexFilterId(value: string): string | undefined {
  const segments = value.split('/');
  return segments.at(-1);
}

export const openAlexTaxonomyItemSchema = z.object({
  id: z.string().url().max(512),
  label: z.string().min(1).max(500),
  level: openAlexTaxonomyLevelSchema,
  parent: z.object({
    id: z.string().url().max(512),
    label: z.string().min(1).max(500),
    level: openAlexTaxonomyLevelSchema,
  }).strict().optional(),
  description: z.string().max(2000).optional(),
}).strict();

export const openAlexTaxonomyPageSchema = z.object({
  items: z.array(openAlexTaxonomyItemSchema).max(100),
  nextCursor: z.string().max(5000).nullable(),
}).strict();

export type OpenAlexTaxonomyItem = z.infer<typeof openAlexTaxonomyItemSchema>;
export type OpenAlexTaxonomyPage = z.infer<typeof openAlexTaxonomyPageSchema>;

export const picocWizardClassifyRequestSchema = z.object({
  title: z.string().trim().min(1).max(4000),
  abstract: z.string().trim().min(1).max(4000),
  consent: z.object({ accepted: z.literal(true), disclosureVersion: z.string().trim().min(1).max(100) }).strict(),
}).strict().superRefine((value, context) => {
  const validated = openAlexTextInputSchema.safeParse({ title: value.title, abstract: value.abstract });
  if (!validated.success) {
    for (const issue of validated.error.issues) context.addIssue(issue);
  }
});

export const picocWizardClassifyResultSchema = z.object({
  classifierVersion: z.literal('2'),
  primaryTopic: openAlexTextResultSchema.shape.primaryTopic,
  alternatives: z.array(openAlexTextResultSchema.shape.topics.element).max(100),
  keywords: z.array(openAlexTextResultSchema.shape.keywords.element.extend({ provenance: z.literal('openalex') })).max(200),
  providerNote: z.string().max(1000).nullable(),
}).strict();

export type PicocWizardClassifyResult = z.infer<typeof picocWizardClassifyResultSchema>;

export const openAlexTaxonomyProviderResponseSchema = z.object({
  meta: z.object({ next_cursor: z.string().max(5000).nullable().optional() }).passthrough().optional(),
  results: z.array(z.unknown()).max(100),
}).passthrough();

export const openAlexTaxonomyProviderItemSchema = z.object({
  id: z.string().url().max(512),
  display_name: z.string().min(1).max(500),
  description: z.string().max(2000).optional(),
  domain: z.object({ id: z.string().url().max(512), display_name: z.string().min(1).max(500) }).passthrough().optional(),
  field: z.object({ id: z.string().url().max(512), display_name: z.string().min(1).max(500) }).passthrough().optional(),
  subfield: z.object({ id: z.string().url().max(512), display_name: z.string().min(1).max(500) }).passthrough().optional(),
}).passthrough();
