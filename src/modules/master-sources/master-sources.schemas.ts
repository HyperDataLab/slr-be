import { z } from 'zod';

const sourceFields = {
  sourceName: z.string().trim().min(1).max(120),
  baseUrl: z.string().trim().url(),
  isActive: z.boolean(),
  logoUrl: z.union([z.string().trim().url(), z.literal('')]).optional(),
};

export const createMasterSourceSchema = z.object({
  body: z.object(sourceFields),
});

export const updateMasterSourceSchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    sourceName: sourceFields.sourceName.optional(),
    baseUrl: sourceFields.baseUrl.optional(),
    isActive: sourceFields.isActive.optional(),
    logoUrl: sourceFields.logoUrl,
  }).refine((body) => Object.keys(body).length > 0, 'At least one field is required'),
});

export const masterSourceIdSchema = z.object({
  params: z.object({ id: z.string().trim().min(1) }),
});
