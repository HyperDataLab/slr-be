import { z } from 'zod';

export const taxonomyLevelSchema = z.enum(['domain', 'field', 'subfield', 'topic']);
export const artifactKindSchema = z.enum([
  'SOURCE_PDF', 'METADATA_SNAPSHOT', 'GROBID_TEI', 'FULLTEXT_MARKDOWN', 'STRUCTURED_SECTIONS',
  'REFERENCES', 'TABLES', 'FIGURES', 'PAPER_ANALYSIS_JSON', 'FETCHER_FULLTEXT_MARKDOWN', 'FETCHER_FULLTEXT_MAPPING',
]);

const openAlexId = z.string().trim().min(1).max(200).optional();
const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true').optional();

export const workSearchQuerySchema = z.object({
  domainId: openAlexId,
  fieldId: openAlexId,
  subfieldId: openAlexId,
  topicId: openAlexId,
  q: z.string().trim().min(1).max(200).optional(),
  doi: z.string().trim().min(1).max(300).optional(),
  openAlexId: z.string().trim().min(1).max(200).optional(),
  journal: z.string().trim().min(1).max(300).optional(),
  journalIssn: z.string().trim().min(4).max(20)
    .refine((value) => /^\d{7}[\dXx]$/.test(value.replace(/[-\s]/g, '')), 'ISSN must contain 8 characters').optional(),
  language: z.string().trim().min(1).max(30).optional(),
  publicationType: z.string().trim().min(1).max(100).optional(),
  articleGenre: z.enum(['research-article', 'review', 'systematic-review', 'meta-analysis', 'short-communication', 'case-study', 'conference-paper', 'editorial', 'letter', 'other']).optional(),
  license: z.string().trim().min(1).max(100).optional(),
  textMiningAllowed: booleanQuery,
  updatedSince: z.string().datetime({ offset: true }).optional(),
  yearFrom: z.coerce.number().int().min(1000).max(3000).optional(),
  yearTo: z.coerce.number().int().min(1000).max(3000).optional(),
  hasPdf: booleanQuery,
  hasFullText: booleanQuery,
  hasAnalysis: booleanQuery,
  hasClassification: booleanQuery,
  openAccessOnly: booleanQuery,
  needsFetcherProcessing: booleanQuery,
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(512).optional(),
}).strict().superRefine((query, context) => {
  if (query.yearFrom !== undefined && query.yearTo !== undefined && query.yearFrom > query.yearTo) {
    context.addIssue({ code: 'custom', path: ['yearFrom'], message: 'yearFrom must be less than or equal to yearTo' });
  }
});

export const taxonomyQuerySchema = z.object({
  level: taxonomyLevelSchema,
  parentId: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
}).strict();

export const journalSearchQuerySchema = z.object({
  search: z.preprocess(
    (value) => typeof value === 'string' && !value.trim() ? undefined : value,
    z.string().trim().min(2).max(200).optional(),
  ),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().max(2048).optional(),
}).strict();

export const batchWorksRequestSchema = z.object({
  workIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
  includeArtifacts: z.boolean().default(false),
  enrichMetadata: z.boolean().default(false),
}).strict().superRefine((value, context) => {
  if (value.enrichMetadata && value.workIds.length > 10) {
    context.addIssue({ code: 'custom', path: ['workIds'], message: 'enrichMetadata is limited to 10 works per request' });
  }
});

const facetFieldNames = ['language', 'publicationType', 'articleGenre', 'fieldId', 'subfieldId', 'domainId', 'license', 'oaStatus', 'textMiningAllowed'] as const;
export const workFacetsQuerySchema = z.object({
  domainId: openAlexId,
  fieldId: openAlexId,
  subfieldId: openAlexId,
  topicId: openAlexId,
  q: z.string().trim().min(1).max(200).optional(),
  doi: z.string().trim().min(1).max(300).optional(),
  openAlexId: z.string().trim().min(1).max(200).optional(),
  journal: z.string().trim().min(1).max(300).optional(),
  journalIssn: z.string().trim().min(4).max(20)
    .refine((value) => /^\d{7}[\dXx]$/.test(value.replace(/[-\s]/g, '')), 'ISSN must contain 8 characters').optional(),
  language: z.string().trim().min(1).max(30).optional(),
  publicationType: z.string().trim().min(1).max(100).optional(),
  articleGenre: z.enum(['research-article', 'review', 'systematic-review', 'meta-analysis', 'short-communication', 'case-study', 'conference-paper', 'editorial', 'letter', 'other']).optional(),
  license: z.string().trim().min(1).max(100).optional(),
  textMiningAllowed: booleanQuery,
  updatedSince: z.string().datetime({ offset: true }).optional(),
  yearFrom: z.coerce.number().int().min(1000).max(3000).optional(),
  yearTo: z.coerce.number().int().min(1000).max(3000).optional(),
  hasPdf: booleanQuery,
  hasFullText: booleanQuery,
  hasAnalysis: booleanQuery,
  hasClassification: booleanQuery,
  openAccessOnly: booleanQuery,
  needsFetcherProcessing: booleanQuery,
  limit: z.coerce.number().int().min(1).max(100).default(100),
  fields: z.string().optional().transform((value, context) => {
    if (!value) return [...facetFieldNames];
    const fields = [...new Set(value.split(',').map((field) => field.trim()).filter(Boolean))];
    const unknown = fields.filter((field) => !facetFieldNames.includes(field as typeof facetFieldNames[number]));
    if (fields.length === 0 || unknown.length > 0) {
      context.addIssue({ code: 'custom', message: unknown.length ? `Unsupported facet field(s): ${unknown.join(', ')}` : 'fields must contain a facet field' });
      return [];
    }
    return fields as Array<typeof facetFieldNames[number]>;
  }),
}).strict().superRefine((query, context) => {
  if (query.yearFrom !== undefined && query.yearTo !== undefined && query.yearFrom > query.yearTo) {
    context.addIssue({ code: 'custom', path: ['yearFrom'], message: 'yearFrom must be less than or equal to yearTo' });
  }
});

export const workChangesQuerySchema = z.object({
  since: z.string().datetime({ offset: true }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(512).optional(),
}).strict();

export const artifactListQuerySchema = z.object({
  kind: artifactKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const metadataFormatSchema = z.enum(['json', 'ris', 'bibtex']);
export const analysisSchemaVersionSchema = z.string().trim().regex(/^[A-Za-z0-9._-]{1,64}$/);
export const analysisArtifactTypeSchema = z.enum(['analysis-json', 'fulltext-markdown', 'fulltext-mapping', 'source-pdf']);

export const analysisSummarySections = ['terms', 'keywords', 'outline', 'writingStyle', 'toulmin', 'aif', 'craftOfResearch'] as const;
export type AnalysisSummarySection = typeof analysisSummarySections[number];

const analysisSummaryIncludeSchema = z.string().optional().transform((value, context): AnalysisSummarySection[] => {
  if (value === undefined) return [...analysisSummarySections];
  const requested = value.split(',').map((item) => item.trim()).filter(Boolean);
  const unknown = requested.filter((item) => !analysisSummarySections.includes(item as AnalysisSummarySection));
  if (requested.length === 0 || unknown.length > 0) {
    context.addIssue({
      code: 'custom',
      message: unknown.length ? `Unsupported include value(s): ${unknown.join(', ')}` : 'include must contain at least one section',
    });
    return [];
  }
  return [...new Set(requested)] as AnalysisSummarySection[];
});

export const analysisSummaryQuerySchema = z.object({
  include: analysisSummaryIncludeSchema,
  includeEvidence: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  maxItemsPerSection: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export type AnalysisSummaryQuery = z.infer<typeof analysisSummaryQuerySchema>;

export type WorkSearchQuery = z.infer<typeof workSearchQuerySchema>;
export type JournalSearchQuery = z.infer<typeof journalSearchQuerySchema>;
export type TaxonomyQuery = z.infer<typeof taxonomyQuerySchema>;
export type WorkFacetsQuery = z.infer<typeof workFacetsQuerySchema>;
export type WorkChangesQuery = z.infer<typeof workChangesQuerySchema>;
