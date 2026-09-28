import { z } from 'zod';

export const syncUserSchema = z.object({
  body: z.object({
    email: z.string().email(),
    displayName: z.string().min(1).optional(),
    photoURL: z.string().url().optional(),
  }),
});
