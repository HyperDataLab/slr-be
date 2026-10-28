import { z } from 'zod';

export const PAPER_AI_ANALYSIS_SCHEMA_VERSION = '1.0.0';
export const PAPER_AI_ANALYSIS_COLLECTION = 'paperAiAnalyses';
export const PAPER_AI_ANALYSIS_STATUSES = [
  'QUEUED', 'PROCESSING', 'WAITING_FOR_SOURCE', 'COMPLETED', 'FAILED',
] as const;

export type PaperAiAnalysisStatus = (typeof PAPER_AI_ANALYSIS_STATUSES)[number];
export type PaperAiContentLevel = 'FULL_TEXT' | 'PARTIAL_FULL_TEXT' | 'ABSTRACT';

export const AiEvidenceSchema = z.object({
  text: z.string().trim().min(1),
  quote: z.string().trim().min(1),
  section: z.string().nullable(),
}).strict();

const ImradSectionSchema = z.object({
  summary: z.string(),
  evidence: z.array(AiEvidenceSchema),
}).strict();

const ToulminComponentSchema = z.object({
  text: z.string().trim().min(1),
  evidence: z.array(AiEvidenceSchema),
}).strict();

const ToulminArgumentSchema = z.object({
  claim: ToulminComponentSchema,
  grounds: z.array(ToulminComponentSchema),
  warrant: ToulminComponentSchema.nullable(),
  backing: ToulminComponentSchema.nullable(),
  qualifier: z.string().nullable(),
  rebuttal: ToulminComponentSchema.nullable(),
}).strict();

export const PaperAiModelOutputSchema = z.object({
  imrad: z.object({
    introduction: ImradSectionSchema,
    methods: ImradSectionSchema,
    results: ImradSectionSchema,
    discussion: ImradSectionSchema,
  }).strict(),
  arguments: z.array(ToulminArgumentSchema),
  limitations: z.array(z.string()),
}).strict();

export type PaperAiModelOutput = z.infer<typeof PaperAiModelOutputSchema>;

export const CrossPaperRelationOutputSchema = z.object({
  relations: z.array(z.object({
    source_paper_id: z.string().min(1),
    source_node_id: z.string().min(1),
    target_paper_id: z.string().min(1),
    target_node_id: z.string().min(1),
    relation: z.enum(['supports', 'contradicts', 'qualifies']),
    rationale: z.string().trim().min(1),
    source_evidence_ids: z.array(z.string().trim().min(1)).min(1).max(3),
    target_evidence_ids: z.array(z.string().trim().min(1)).min(1).max(3),
  }).strict()),
  limitations: z.array(z.string()),
}).strict();

export type CrossPaperRelationOutput = z.infer<typeof CrossPaperRelationOutputSchema>;

export interface LocatedAiEvidence {
  text: string;
  quote: string;
  section: string | null;
  quote_is_exact: boolean;
  quote_match_method?: 'EXACT' | 'NORMALIZED' | 'ELLIPSIS_EXPANDED' | 'UNVERIFIED';
  source_location: {
    section: string | null;
    paragraph: number | null;
    char_start?: number;
    char_end?: number;
  };
}

export interface LocatedAiComponent {
  text: string;
  evidence: LocatedAiEvidence[];
}

export interface PaperAiAnalysisResult {
  schema_version: typeof PAPER_AI_ANALYSIS_SCHEMA_VERSION;
  project_id: string;
  paper_id: string;
  paper_title: string;
  source: {
    level: PaperAiContentLevel;
    source_asset_id: string | null;
    source_revision: string;
    source_hash: string;
    analyzed_at: string;
    provider: string;
    model: string | null;
    coverage: 'COMPLETE' | 'TRUNCATED';
  };
  imrad: {
    introduction: { summary: string; evidence: LocatedAiEvidence[] };
    methods: { summary: string; evidence: LocatedAiEvidence[] };
    results: { summary: string; evidence: LocatedAiEvidence[] };
    discussion: { summary: string; evidence: LocatedAiEvidence[] };
  };
  toulmin_arguments: Array<{
    argument_id: string;
    claim: LocatedAiComponent;
    grounds: LocatedAiComponent[];
    warrant: LocatedAiComponent | null;
    backing: LocatedAiComponent | null;
    qualifier: string | null;
    rebuttal: LocatedAiComponent | null;
  }>;
  aif_graph: {
    artifact_id: string;
    artifact_type: 'A3';
    schema_version: string;
    title: string;
    nodes: Array<Record<string, unknown>>;
    edges: Array<Record<string, unknown>>;
    extensions: Record<string, unknown>;
  };
  limitations: string[];
  validation: {
    status: 'VALID' | 'NEEDS_REVIEW';
    issues: Array<{ code: string; message: string; path?: string }>;
  };
}

export interface PaperAiAnalysisListItem {
  paper_id: string;
  title: string;
  status: PaperAiAnalysisStatus | 'NOT_STARTED';
  paper_status: string;
  is_duplicate: boolean;
  source_level: PaperAiContentLevel | null;
  source_revision: string | null;
  analysis_updated_at: string | null;
  error: { code: string; message: string } | null;
  argument_count: number;
}

export interface CrossPaperRelation {
  source_paper_id: string;
  source_paper_title: string;
  source_node_id: string;
  target_paper_id: string;
  target_paper_title: string;
  target_node_id: string;
  relation: 'supports' | 'contradicts' | 'qualifies';
  rationale: string;
  source_evidence?: Array<{ evidence_id: string; component: string; section: string | null; quote: string }>;
  target_evidence?: Array<{ evidence_id: string; component: string; section: string | null; quote: string }>;
}

export interface CrossPaperAnalysisResult {
  schema_version: typeof PAPER_AI_ANALYSIS_SCHEMA_VERSION;
  project_id: string;
  generated_at: string;
  provider: string;
  model: string | null;
  analyzed_paper_count: number;
  project_paper_count: number;
  relations: CrossPaperRelation[];
  aif_graph: PaperAiAnalysisResult['aif_graph'];
  limitations: string[];
  validation: { status: 'VALID' | 'NEEDS_REVIEW'; issues: Array<{ code: string; message: string }> };
}
