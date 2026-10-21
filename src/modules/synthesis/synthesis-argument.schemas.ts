import { z } from 'zod';
import { ARGUMENT_LINK_TYPES, ARGUMENT_NODE_TYPES } from './synthesis-argument.types.js';

const nullableText = z.string().trim().max(20000).nullable().optional();

const sourceAnchorSchema = z.object({
  exactQuote: z.string().trim().min(1).max(20000),
  sourceAssetId: nullableText,
  sourceRevision: nullableText,
  sourceHash: nullableText,
  startOffset: z.number().int().nonnegative().nullable().optional(),
  endOffset: z.number().int().nonnegative().nullable().optional(),
  pdfPage: z.number().int().positive().nullable().optional(),
  section: nullableText,
  paragraph: nullableText,
  pdfHighlightCoordinates: nullableText,
});

const argumentNodeSchema = z.object({
  id: z.string().trim().min(1).max(120),
  type: z.enum(ARGUMENT_NODE_TYPES),
  text: z.string().trim().min(1).max(20000),
  normalizedClaimId: z.string().trim().max(200).nullable().optional(),
  source: sourceAnchorSchema.nullable().optional(),
});

const argumentEdgeSchema = z.object({
  id: z.string().trim().min(1).max(120),
  fromNodeId: z.string().trim().min(1).max(120),
  toNodeId: z.string().trim().min(1).max(120),
});

export const upsertArgumentGraphSchema = z.object({
  params: z.object({ paperId: z.string().trim().min(1) }).passthrough(),
  body: z.object({
    expectedVersion: z.number().int().nonnegative().optional(),
    nodes: z.array(argumentNodeSchema).max(2000),
    edges: z.array(argumentEdgeSchema).max(4000),
  }),
}).passthrough();

export const createArgumentWebLinkSchema = z.object({
  body: z.object({
    fromPaperId: z.string().trim().min(1),
    fromNodeId: z.string().trim().min(1),
    toPaperId: z.string().trim().min(1),
    toNodeId: z.string().trim().min(1),
    relation: z.enum(ARGUMENT_LINK_TYPES),
    note: nullableText,
  }),
}).passthrough();

