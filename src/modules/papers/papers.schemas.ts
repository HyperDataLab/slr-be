import { z } from 'zod';

const queryBoolean = z.preprocess(
  (value) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  },
  z.boolean()
).optional();

export const createPaperSchema = z.object({
  body: z.object({
    title: z.string().min(1),
    abstract: z.string().optional(),
    authors: z.array(z.union([z.string(), z.object({ name: z.string(), affiliation: z.string().optional() })])).default([]),
    doi: z.string().optional(),
    year: z.number().int().optional(),
    journal: z.string().optional(),
    journalIssn: z.string().optional(),
    volume: z.string().optional(),
    issue: z.string().optional(),
    pages: z.string().optional(),
    classification: z.object({
      primaryTopicId: z.string().optional(),
      topicIds: z.array(z.string()).optional(),
      subfieldIds: z.array(z.string()).optional(),
      fieldIds: z.array(z.string()).optional(),
      domainIds: z.array(z.string()).optional(),
      taxonomyVersion: z.string().optional(),
    }).optional(),
    source: z.string().default('MANUAL'),
  }),
});

export const importPapersBatchSchema = z.object({
  body: z.object({
    source: z.string().min(1),
    papers: z.array(
      z.object({
        title: z.string().min(1),
        abstract: z.string().optional(),
        authors: z.array(z.union([z.string(), z.object({ name: z.string(), affiliation: z.string().optional() })])).default([]),
        doi: z.string().optional(),
        year: z.number().int().optional(),
        journal: z.string().optional(),
        journalIssn: z.string().optional(),
        volume: z.string().optional(),
        issue: z.string().optional(),
        pages: z.string().optional(),
        sourceId: z.string().optional(),
      })
    ).min(1),
  }),
});

export const listPapersQuerySchema = z.object({
  query: z.object({
    status: z.enum([
      'IMPORTED',
      'DUPLICATE',
      'SCREENING_TITLE_ABSTRACT',
      'SCREENING_FULL_TEXT',
      'INCLUDED',
      'EXCLUDED',
    ]).optional(),
    limit: z.coerce.number().min(1).max(100).default(50),
    cursor: z.string().optional(),
    searchText: z.string().optional(),
    keyword: z.string().optional(),
    yearFrom: z.coerce.number().int().optional(),
    yearTo: z.coerce.number().int().optional(),
    paperSource: z.string().optional(),
    searchSourceId: z.string().optional(),
    importBatchId: z.string().optional(),
    doiState: z.enum(['all', 'has', 'missing']).optional(),
    fullTextState: z.enum(['all', 'has', 'missing']).optional(),
    onlyUnused: queryBoolean,
    recentlyImported: queryBoolean,
    pageNumber: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  }).passthrough(),
});

export const assignPapersSchema = z.object({
  body: z.object({
    paperIds: z.array(z.string().min(1)).min(1),
    memberIds: z.array(z.string().min(1)).length(2),
    studySelectionProcessId: z.string().min(1),
    phase: z.coerce.number().int().min(1).max(2),
  }),
});
