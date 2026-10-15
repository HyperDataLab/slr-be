import { z } from 'zod';
import { normalizeOpenAlexInputText, type OpenAlexTextResult } from './openalex-text.schemas.js';

export const PICOC_WIZARD_DISCLOSURE_VERSION = 'openalex-2026-10' as const;
export const PICOC_WIZARD_CONSENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const canonicalId = z.string().max(500).regex(/^https:\/\/openalex\.org\/(?:domains\/[1-4]|fields\/\d+|subfields\/\d+|T\d+)$/);
const levelSchema = z.enum(['domain', 'field', 'subfield', 'topic']);

export const taxonomyQuerySchema = z.object({
  level: levelSchema,
  parentId: canonicalId.optional(),
  search: z.string().trim().max(200).optional(),
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict().superRefine((value, ctx) => {
  const parentLevel = { field: 'domain', subfield: 'field', topic: 'subfield' } as const;
  if (value.level === 'domain' && value.parentId) ctx.addIssue({ code: 'custom', path: ['parentId'], message: 'Domains cannot have a parent' });
  if (value.level !== 'domain' && !value.parentId) ctx.addIssue({ code: 'custom', path: ['parentId'], message: `${value.level} browsing requires its parent ID` });
  if (value.parentId && value.level !== 'domain') {
    const expected = parentLevel[value.level];
    const actual = value.parentId.includes('/domains/') ? 'domain' : value.parentId.includes('/fields/') ? 'field' : value.parentId.includes('/subfields/') ? 'subfield' : 'topic';
    if (actual !== expected) ctx.addIssue({ code: 'custom', path: ['parentId'], message: `${value.level} requires a ${expected} parent` });
  }
});

export const picocWizardClassifyRequestSchema = z.object({
  title: z.string().max(4000),
  abstract: z.string().max(4000),
  consent: z.object({
    accepted: z.literal(true),
    disclosureVersion: z.literal(PICOC_WIZARD_DISCLOSURE_VERSION),
  }).strict(),
}).strict().superRefine(({ title, abstract }, ctx) => {
  const titleLength = Array.from(normalizeOpenAlexInputText(title)).length;
  const abstractLength = Array.from(normalizeOpenAlexInputText(abstract)).length;
  const combined = titleLength + abstractLength;
  if (!titleLength || !abstractLength || titleLength > 2000 || abstractLength > 2000 || combined < 20 || combined > 2000) {
    ctx.addIssue({ code: 'custom', path: ['abstract'], message: 'Title and abstract must both be present and total 20 to 2000 normalized characters' });
  }
});

export const taxonomyItemSchema = z.object({
  id: canonicalId,
  label: z.string().min(1).max(500),
  level: levelSchema,
  parent: z.object({ id: canonicalId, label: z.string().min(1).max(500), level: levelSchema }).strict().optional(),
  description: z.string().max(2000).optional(),
}).strict();

export const taxonomyPageSchema = z.object({
  items: z.array(taxonomyItemSchema).max(100),
  nextCursor: z.string().max(2048).nullable(),
}).strict();

export type TaxonomyLevel = z.infer<typeof levelSchema>;
export type TaxonomyQuery = z.infer<typeof taxonomyQuerySchema>;
export type TaxonomyItem = z.infer<typeof taxonomyItemSchema>;
export type TaxonomyPage = z.infer<typeof taxonomyPageSchema>;
export type PicocWizardClassification = Pick<OpenAlexTextResult, 'classifierVersion' | 'primaryTopic' | 'providerNote'> & {
  alternatives: OpenAlexTextResult['topics'];
  keywords: Array<OpenAlexTextResult['keywords'][number] & { provenance: 'openalex' }>;
  consentId: string;
};
