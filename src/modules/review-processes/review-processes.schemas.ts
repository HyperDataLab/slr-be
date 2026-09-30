import { z } from 'zod';

export const addSelectedPapersSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
  body: z.object({
    paperIds: z.array(z.string().min(1)).min(1).max(500),
  }),
});

export const addPapersFromFilterSettingSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
  body: z.object({
    filterSettingId: z.string().min(1),
  }),
});
