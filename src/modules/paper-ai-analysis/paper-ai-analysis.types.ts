import { z } from 'zod';

export const PAPER_AI_ANALYSIS_SCHEMA_VERSION = '1.0.0';
export const PAPER_AI_ANALYSIS_COLLECTION = 'paperAiAnalyses';
export const PAPER_AI_ANALYSIS_STATUSES = [
  'QUEUED', 'PROCESSING', 'WAITING_FOR_SOURCE', 'COMPLETED', 'FAILED',
] as const;

export type PaperAiAnalysisStatus = (typeof PAPER_AI_ANALYSIS_STATUSES)[number];
export type PaperAiContentLevel = 'FULL_TEXT' | 'PARTIAL_FULL_TEXT' | 'ABSTRACT';

export const PaperEvidenceReviewInputSchema = z.object({
  analysis_id: z.string().trim().min(1).max(120),
  evidence_path: z.string().trim().min(1).max(200).regex(
    /^(?:imrad\.(?:introduction|methods|results|discussion)\.evidence\[\d+\]|arguments\[\d+\]\.(?:claim|warrant|backing|rebuttal|grounds\[\d+\])\.evidence\[\d+\])$/,
  ),
  decision: z.enum(['VERIFIED', 'CORRECTED', 'REJECTED']),
  corrected_quote: z.string().trim().max(5000).optional(),
  source_location: z.string().trim().max(160).optional(),
  note: z.string().trim().max(2000).optional(),
}).superRefine((value, context) => {
  if (value.decision === 'CORRECTED' && !value.corrected_quote) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['corrected_quote'], message: 'A corrected quotation is required.' });
  }
  if (value.decision === 'REJECTED' && !value.note) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Explain why this quotation was rejected.' });
  }
});

export const PaperAnalysisReviewInputSchema = z.object({
  analysis_id: z.string().trim().min(1).max(120),
  decision: z.enum(['VERIFIED', 'CHANGES_REQUESTED']),
  note: z.string().trim().max(2000).optional(),
}).superRefine((value, context) => {
  if (value.decision === 'CHANGES_REQUESTED' && !value.note) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Explain what needs to change.' });
  }
});

export const PaperAifEdgeReviewInputSchema = z.object({
  analysis_id: z.string().trim().min(1).max(120),
  edge_id: z.string().trim().min(1).max(120),
  decision: z.enum(['VERIFIED', 'REJECTED']),
  note: z.string().trim().max(2000).optional(),
}).superRefine((value, context) => {
  if (value.decision === 'REJECTED' && !value.note) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Explain why this AIF edge was rejected.' });
  }
});

export const CrossPaperRelationReviewInputSchema = z.object({
  generated_at: z.string().trim().min(1).max(120),
  decision: z.enum(['VERIFIED', 'CORRECTED', 'REJECTED']),
  corrected_relation: z.enum(['supports', 'contradicts', 'qualifies']).optional(),
  corrected_rationale: z.string().trim().max(3000).optional(),
  note: z.string().trim().max(2000).optional(),
}).superRefine((value, context) => {
  if (value.decision === 'CORRECTED' && (!value.corrected_relation || !value.corrected_rationale)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['corrected_rationale'], message: 'Choose a corrected relation and explain it.' });
  }
  if (value.decision === 'REJECTED' && !value.note) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Explain why this relation was rejected.' });
  }
});

export type PaperEvidenceReviewInput = z.infer<typeof PaperEvidenceReviewInputSchema>;
export type PaperAnalysisReviewInput = z.infer<typeof PaperAnalysisReviewInputSchema>;
export type PaperAifEdgeReviewInput = z.infer<typeof PaperAifEdgeReviewInputSchema>;
export type CrossPaperRelationReviewInput = z.infer<typeof CrossPaperRelationReviewInputSchema>;

export interface HumanReviewRecord {
  reviewed_by?: string;
  reviewed_at?: string;
  note?: string;
}

export interface PaperAnalysisHumanReview extends HumanReviewRecord {
  decision: 'UNREVIEWED' | 'IN_REVIEW' | 'VERIFIED' | 'CHANGES_REQUESTED';
  evidence_reviewed_count: number;
  evidence_count: number;
  edge_reviewed_count: number;
  edge_count: number;
}

export interface EvidenceHumanReview extends HumanReviewRecord {
  decision: 'VERIFIED' | 'CORRECTED' | 'REJECTED';
  corrected_quote?: string;
  source_location?: string;
}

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
  human_review?: EvidenceHumanReview;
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
  human_review?: PaperAnalysisHumanReview;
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
  human_review_status?: PaperAnalysisHumanReview['decision'];
  evidence_reviewed_count?: number;
  evidence_count?: number;
  edge_reviewed_count?: number;
  edge_count?: number;
}

export interface CrossPaperRelation {
  relation_id?: string;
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
  human_review?: HumanReviewRecord & {
    decision: 'VERIFIED' | 'CORRECTED' | 'REJECTED';
    corrected_relation?: 'supports' | 'contradicts' | 'qualifies';
    corrected_rationale?: string;
  };
  effective_relation?: 'supports' | 'contradicts' | 'qualifies';
  effective_rationale?: string;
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
  human_review?: { reviewed_count: number; relation_count: number };
  aif_graph: PaperAiAnalysisResult['aif_graph'];
  limitations: string[];
  validation: { status: 'VALID' | 'NEEDS_REVIEW'; issues: Array<{ code: string; message: string }> };
}
