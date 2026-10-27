import { z } from 'zod';

/** Mirrors the real Fetcher response envelope while leaving nested versioned payloads additive. */
export const paperFetcherAnalysisSchema = z.object({
  analysis: z.object({
    doi: z.string().trim().min(1),
    status: z.string().optional(),
    provider: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
    draft: z.object({
      summary: z.string(), objective: z.string(), methodology: z.string(), population_or_data: z.string(),
      intervention_or_topic: z.string(), outcomes: z.string(), key_findings: z.string(), limitations: z.string(),
      conclusion: z.string(), review_relevance: z.string(),
    }).passthrough(),
    argumentation: z.object({
      analysis_payload: z.object({ schema_version: z.union([z.string(), z.number()]) }).passthrough(),
      graph: z.object({ nodes: z.array(z.unknown()), edges: z.array(z.unknown()) }).passthrough(),
      propositions: z.array(z.unknown()),
      relations: z.array(z.unknown()),
      sections: z.array(z.unknown()),
    }).passthrough(),
  }).passthrough(),
}).passthrough();

export const newPaperMetadataSchema = z.object({
  title: z.string().trim().min(1).max(2000),
  abstract: z.string().max(100_000).optional(),
  authors: z.array(z.union([z.string(), z.object({ name: z.string().min(1), affiliation: z.string().optional(), orcid: z.string().optional() }).passthrough()])).max(500).optional(),
  year: z.number().int().min(1000).max(3000).optional(),
  journal: z.string().max(2000).optional(),
}).passthrough();

export const artifactTypeSchema = z.enum(['analysis-json', 'fulltext-markdown', 'source-pdf']);
