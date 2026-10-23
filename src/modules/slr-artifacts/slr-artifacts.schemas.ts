import { z } from 'zod';
import { FIELD_ROLES, SLR_ARTIFACT_TYPES } from './slr-artifacts.types.js';

const fieldRoleSchema = z.enum(FIELD_ROLES);

const dimensionRefSchema = z.union([
  z.object({ field_id: z.string().trim().min(1) }).strict(),
  z.object({ role: fieldRoleSchema }).strict(),
]);

export const generateRunBodySchema = z.object({
  a3Mode: z.enum(['deterministic', 'ai']).default('deterministic'),
  /** Field id -> role; `null` excludes a field from synthesis. Overrides presets and heuristics. */
  fieldRoles: z.record(z.string().trim().min(1), fieldRoleSchema.nullable()).optional(),
  researchQuestionId: z.string().trim().min(1).optional(),
  contextGroupBy: z.enum(['outcome', 'intervention', 'population_context', 'context']).default('outcome'),
  gapMap: z.object({ rows: dimensionRefSchema, columns: dimensionRefSchema }).strict().optional(),
  sparseThreshold: z.number().int().min(1).max(20).default(1),
}).strict();

export const reviewArtifactBodySchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(2000).optional(),
}).strict();

export const validateA3BodySchema = z.object({
  graph: z.unknown().refine((value) => value !== undefined, 'graph is required'),
  runId: z.string().trim().min(1).optional(),
}).strict();

export const artifactTypeSchema = z.enum(SLR_ARTIFACT_TYPES);
export const storedPayloadKeySchema = z.union([artifactTypeSchema, z.literal('corpus')]);
export const runIdSchema = z.string().regex(/^run-[0-9]{14}-[a-z0-9]{6}$/);
