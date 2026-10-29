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
  journalIssn: z.string().max(40).optional(),
  volume: z.string().max(100).optional(),
  issue: z.string().max(100).optional(),
  pages: z.string().max(200).optional(),
  publicationDate: z.string().max(100).optional(),
  publisher: z.string().max(1000).optional(),
  language: z.string().max(100).optional(),
  publicationType: z.string().max(200).optional(),
  openAlexId: z.string().max(300).optional(),
  keywords: z.union([z.array(z.string().max(500)).max(500), z.string().max(20_000)]).optional(),
  externalIdentifiers: z.record(z.string().max(100), z.string().max(1000)).optional(),
  sourceUrl: z.string().max(4000).optional(),
  sourceProvider: z.string().max(200).optional(),
  sourceId: z.string().max(1000).optional(),
  sourcePriority: z.number().int().min(0).max(1000).optional(),
}).passthrough();

const fetcherMappingSectionSchema = z.object({
  section_id: z.string().min(1).max(500),
  ordinal: z.number().int().positive(),
  section_type: z.string().min(1).max(100),
  heading: z.string(),
  parent_section_id: z.string().nullable().optional(),
  // Front matter such as Abstract is a root-level section and uses depth 0.
  depth: z.number().int().nonnegative().optional(),
  structure_id: z.string().nullable().optional(),
  parent_structure_id: z.string().nullable().optional(),
  heading_source: z.string().optional(),
  structural_kind: z.string().optional(),
  text: z.string(),
  start_offset: z.number().int().nonnegative(),
  end_offset: z.number().int().nonnegative(),
  page: z.number().int().positive().nullable().optional(),
  page_spans: z.array(z.unknown()).default([]),
  paragraphs: z.array(z.unknown()).default([]),
  character_count: z.number().int().nonnegative(),
}).passthrough();

export const fullTextMappingSchema = z.object({
  schema_version: z.number().int().positive(),
  source_pdf: z.string().min(1).max(1000),
  metadata: z.record(z.string(), z.unknown()),
  full_text: z.string().min(1).max(25_000_000),
  full_text_characters: z.number().int().positive(),
  structure: z.array(z.unknown()),
  sections: z.array(fetcherMappingSectionSchema).min(1).max(20_000),
}).passthrough().superRefine((mapping, context) => {
  const codePoints = Array.from(mapping.full_text);
  if (mapping.full_text_characters !== codePoints.length) {
    context.addIssue({ code: 'custom', path: ['full_text_characters'], message: 'Must equal the full_text Unicode code-point count.' });
  }
  if (mapping.sections.map((section) => section.text).join('\n\n') !== mapping.full_text) {
    context.addIssue({ code: 'custom', path: ['sections'], message: 'Section text must rebuild full_text in order, separated by two line feeds.' });
  }
  mapping.sections.forEach((section, index) => {
    const mappedText = codePoints.slice(section.start_offset, section.end_offset).join('');
    if (section.end_offset < section.start_offset || section.end_offset > codePoints.length || mappedText !== section.text) {
      context.addIssue({ code: 'custom', path: ['sections', index], message: 'Section offsets do not match its text in full_text.' });
    }
    if (section.character_count !== Array.from(section.text).length) {
      context.addIssue({ code: 'custom', path: ['sections', index, 'character_count'], message: 'Must equal the section text Unicode code-point count.' });
    }
  });
});

export const artifactTypeSchema = z.enum(['analysis-json', 'fulltext-markdown', 'fulltext-mapping', 'source-pdf']);
