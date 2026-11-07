import { z } from 'zod';

export const filterSettingSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(200),
    searchText: z.string().optional(),
    filters: z.record(z.string(), z.unknown()).default({}),
  }),
});

export const searchSourceSchema = z.object({
  body: z.object({
    sourceId: z.string().optional(),
    masterSourceId: z.string().optional(),
    projectId: z.string().min(1),
    name: z.string().trim().min(1).max(500),
    url: z.string().url().or(z.literal('')).default(''),
    strategies: z.array(z.unknown()).optional(),
  }),
});

export const searchSourceBulkSchema = z.object({
  body: z.array(searchSourceSchema.shape.body),
});
