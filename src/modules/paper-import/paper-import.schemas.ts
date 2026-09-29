import { z } from 'zod';

const crossrefQuerySchema = z.object({
  query: z.string().optional(),
  queryAuthor: z.string().optional(),
  queryTitle: z.string().optional(),
  rows: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  cursor: z.string().optional(),
  sort: z.string().optional(),
  order: z.enum(['asc', 'desc']).optional(),
});

export const doiImportSchema = z.object({
  body: z.object({
    doi: z.string().min(1),
    projectId: z.string().min(1),
    searchSourceId: z.string().min(1).optional(),
  }),
});

export const crossrefImportSchema = z.object({
  body: z.object({
    query: crossrefQuerySchema,
    projectId: z.string().min(1),
    searchSourceId: z.string().min(1).optional(),
  }),
});

export const crossrefSearchSchema = z.object({
  query: z.object({
    query: z.string().optional(),
    queryAuthor: z.string().optional(),
    queryTitle: z.string().optional(),
    rows: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    cursor: z.string().optional(),
    sort: z.string().optional(),
    order: z.enum(['asc', 'desc']).optional(),
    projectId: z.string().min(1).optional(),
  }),
});
