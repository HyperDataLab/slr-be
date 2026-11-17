import { z } from 'zod';

const countsByYear = z.record(z.string(), z.number());
const authors = z.array(z.unknown());
const requiredValue = z.unknown().refine((value) => value !== undefined);

export const labResearchPaperSchema = z.object({
  id: z.string(), doi: z.string().optional(), title: z.string().optional(), year: z.number().optional(),
  type: z.string().optional(), venue: z.object({ name: z.string().optional(), issn: z.unknown().optional() }).passthrough().optional(),
  authors, author_count: z.number(), cited_by_count: z.number(), counts_by_year: countsByYear,
  oa: z.object({ is_oa: z.boolean(), pdf_url: z.string().optional() }).passthrough(),
  url: z.string(), sources: z.array(z.unknown()), study_design: z.array(z.unknown()).optional(), retracted: z.boolean().optional(),
}).passthrough();

export const runDuplicationTestOutputSchema = z.object({
  query_used: z.string(), broadened_from: z.string().optional(), mode: z.string(),
  neighbours: z.array(labResearchPaperSchema), existing_reviews: z.array(labResearchPaperSchema).optional(),
  existing_protocols: z.array(labResearchPaperSchema).optional(), prospero_caveat: z.string().optional(), note: z.string(),
}).passthrough();

export const checkGapSaturationOutputSchema = z.object({
  query_used: z.string(), broadened_from: z.string().optional(), window: requiredValue, counts_by_year: countsByYear,
  total_estimate: z.number(), closest_recent: z.array(labResearchPaperSchema), note: z.string(),
}).passthrough();

export const checkRetractionsOutputSchema = z.object({
  checked: z.number(), found: z.number(), retracted_count: z.number(),
  items: z.array(z.object({
    input: z.string(), doi: z.string().nullable(), status: z.enum(['retracted', 'not_retracted', 'not_found', 'invalid']),
    openalex_id: z.string().optional(), title: z.string().optional(), year: z.number().optional(),
  }).passthrough()), note: z.string(),
}).passthrough();

export const verifyReferenceOutputSchema = z.object({
  query_used: z.string(), lookup: requiredValue, status: z.string(),
  candidates: z.array(z.object({
    doi: z.string().optional(), title: z.string().optional(), container_title: z.string().optional(), authors,
    author_count: z.number(), volume: z.string().optional(), issue: z.string().optional(), pages: z.string().optional(),
    issued_year: z.number().optional(), published_online_year: z.number().optional(), published_print_year: z.number().optional(),
    url: z.string().optional(), match_score: z.number().optional(),
  }).passthrough()), note: z.string(),
}).passthrough();
