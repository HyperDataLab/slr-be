import { z } from 'zod';

export const createProjectSchema = z.object({
  body: z
    .object({
      name: z.string().max(200).optional(),
      title: z.string().max(200).optional(),
      description: z.string().max(2000).optional(),
      domain: z.string().optional(),
    })
    .refine((data) => Boolean(data.name?.trim() || data.title?.trim()), {
      message: 'Project name or title is required',
    }),
});

export const createProjectFromOsfFileSchema = z.object({
  body: z.object({}),
});

export const updateProjectSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    domain: z.string().optional(),
    status: z.enum(['PLANNING', 'IDENTIFICATION', 'SCREENING', 'EXTRACTION', 'SYNTHESIS', 'COMPLETED']).optional(),
  }),
});

export const updateDatesSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    id: z.string().optional(),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
  }),
});

export const addMemberSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    userId: z.string().min(1),
    role: z.enum(['LECTURER', 'REVIEWER']),
    email: z.string().email().optional(),
  }),
});

export const updateMemberRoleSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
    userId: z.string().min(1),
  }),
  body: z.object({
    role: z.enum(['OWNER', 'LECTURER', 'REVIEWER']),
  }),
});

export const createReviewProcessSchema = z.object({
  params: z.object({
    projectId: z.string().min(1),
  }),
  body: z.object({
    name: z.string().trim().min(1).max(200),
    notes: z.string().trim().max(5000).optional().nullable(),
  }),
});
