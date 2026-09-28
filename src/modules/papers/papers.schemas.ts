import { z } from 'zod';

export const createPaperSchema = z.object({
  body: z.object({
    title: z.string().min(1),
    abstract: z.string().optional(),
    authors: z.array(z.union([z.string(), z.object({ name: z.string(), affiliation: z.string().optional() })])).default([]),
    doi: z.string().optional(),
    year: z.number().int().optional(),
    journal: z.string().optional(),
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
  }),
});
