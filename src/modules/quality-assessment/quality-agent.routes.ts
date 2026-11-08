import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/firebase.js';
import {
  requireAgentToken,
  type AgentRequest,
} from '../agent-access/agent-access.routes.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePaper, paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { listEligiblePapers } from './quality-eligibility.js';
import { QualityAssignmentService } from './quality-assignment.service.js';
import { QualityService, type DecisionInput } from './quality.service.js';
import { QualityStrategyService } from './quality-strategy.service.js';
import { QualityResolutionService } from './quality-resolution.service.js';
import { QualityPhaseService } from './quality-phase.service.js';
import { calculateReviewerCompletion, isResolutionFinal, type CriterionRef, type StoredAssessment } from './quality-dashboard.js';
import { recordQaAudit } from './quality-audit.js';
import { toProcessId } from './quality-strategy.js';
import { qualityEvidenceSchema } from './quality.schemas.js';
import { qualityQuoteHash, validateQualityEvidence, type QualitySource } from './quality-evidence.js';
import type { QualityCriterion } from './quality.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const router = Router();
router.use(requireAgentToken);

const answerSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const decisionItemSchema = z.object({
  qualityCriterionId: z.string().trim().min(1),
  value: answerSchema,
  comment: z.string().trim().max(2000).nullish(),
  pdfHighlightCoordinates: z.string().max(5000).nullish(),
  evidence: z.array(qualityEvidenceSchema).max(20).nullish(),
}).strict();
const assessmentSchema = z.object({
  notes: z.string().trim().max(2000).nullish(),
  decisionItems: z.array(decisionItemSchema).min(1).max(500),
}).strict();
const challengeSubmitSchema = z.object({
  challengeId: z.string().trim().min(1),
  payloadDigest: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().trim().min(1).max(200),
  confirmation: z.literal(true),
}).strict();
const resolutionDraftSchema = z.object({
  expectedVersion: z.number().int().min(0).optional(),
  finalDecision: z.union([z.literal(0), z.literal(1)]).optional(),
  resolutionNotes: z.string().trim().max(2000).nullish(),
  analysis: z.record(z.string(), z.unknown()).optional(),
}).strict();
const resolutionChallengeSchema = z.object({
  finalDecision: z.union([z.literal(0), z.literal(1)]),
  resolutionNotes: z.string().trim().max(2000).nullish(),
}).strict();
const completeSchema = z.object({ confirmation: z.literal(true) }).strict();

type AgentQualityDraft = {
  projectId: string;
  paperId: string;
  reviewerId: string;
  version: number;
  status: 'DRAFT' | 'SUBMITTED';
  notes?: string | null;
  decisionItems: z.infer<typeof decisionItemSchema>[];
  source: Pick<QualitySource, 'sourceAssetId' | 'sourceRevision' | 'sourceHash'>;
  createdAt: string;
  updatedAt: string;
};

type QualityChallenge = {
  id: string;
  action: 'ASSESSMENT_SUBMIT' | 'RESOLUTION_SUBMIT';
  projectId: string;
  paperId: string;
  agentId: string;
  reviewerId?: string;
  payload: Record<string, unknown>;
  payloadDigest: string;
  expiresAt: string;
  usedAt?: string;
};

const send = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const wrap = (handler: (req: AgentRequest, res: Response) => Promise<unknown>) =>
  (req: AgentRequest, res: Response, next: (error?: unknown) => void) => Promise.resolve(handler(req, res)).catch(next);
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestError(result.error.issues.map((issue) => issue.message).join('; '));
  return result.data;
};
const projectRef = (projectId: string) => db.collection('projects').doc(projectId);
const paperRef = (projectId: string, paperId: string) => papersForProject(projectRef(projectId)).doc(paperId);
const draftRef = (projectId: string, paperId: string, reviewerId: string) =>
  paperRef(projectId, paperId).collection('agentQualityDrafts').doc(reviewerId);
const resolutionDraftRef = (projectId: string, paperId: string, agentId: string) =>
  paperRef(projectId, paperId).collection('agentQualityResolutionDrafts').doc(agentId);
const challengeRef = (projectId: string, paperId: string, challengeId: string) =>
  paperRef(projectId, paperId).collection('agentQualityChallenges').doc(challengeId);
const receiptRef = (projectId: string, paperId: string, agentId: string, action: string, key: string) =>
  paperRef(projectId, paperId).collection('agentQualityReceipts').doc(createHash('sha256').update(`${agentId}:${action}:${key}`).digest('hex'));
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stable(child)]));
  }
  return value;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(stable(value)), 'utf8').digest('hex');

function requireCapability(req: AgentRequest, capability: string): void {
  if (!req.projectAccess?.agentCapabilities?.includes(capability)) {
    throw new ForbiddenError(`This operation requires the ${capability} agent capability`, 'QUALITY_CAPABILITY_REQUIRED');
  }
}

function reviewerIdOf(req: AgentRequest): string {
  requireCapability(req, 'quality:review');
  if (!req.projectAccess?.reviewerId) throw new ForbiddenError('This operation requires a reviewer-scoped agent token', 'QUALITY_REVIEWER_SCOPE_REQUIRED');
  return req.projectAccess.reviewerId;
}

function leader(req: AgentRequest): void {
  requireCapability(req, 'quality:leader');
  if (req.projectAccess?.reviewerId) throw new ForbiddenError('Leader quality operations require a project-scoped agent token', 'QUALITY_LEADER_SCOPE_REQUIRED');
}

async function criteriaOf(projectId: string): Promise<Array<QualityCriterion & { checklistId: string; checklistName: string }>> {
  const strategies = await new QualityStrategyService().listStrategies(projectId);
  return strategies.flatMap((strategy) => strategy.checklists.flatMap((checklist) => checklist.criteria.map((criterion) => ({
    ...criterion, checklistId: checklist.id, checklistName: checklist.name,
  }))));
}

async function eligiblePaper(projectId: string, paperId: string) {
  const found = (await listEligiblePapers(projectRef(projectId))).find(({ id }) => id === paperId);
  if (!found) throw new NotFoundError('Paper is not an included, non-duplicate QA paper', 'QA_PAPER_NOT_FOUND');
  return found;
}

async function assignmentsOf(projectId: string, paperId: string) {
  return (await new QualityAssignmentService().listAssignments(projectId))
    .filter((assignment) => assignment.paperId === paperId)
    .sort((left, right) => left.assignedAt.localeCompare(right.assignedAt));
}

async function assertPaperScope(req: AgentRequest, paperId: string): Promise<{ paper: Record<string, any>; assignments: Awaited<ReturnType<typeof assignmentsOf>> }> {
  const found = await eligiblePaper(req.projectAccess!.projectId, paperId);
  const assignments = await assignmentsOf(req.projectAccess!.projectId, paperId);
  if (req.projectAccess!.reviewerId && !assignments.some((assignment) => assignment.userId === req.projectAccess!.reviewerId)) {
    throw new NotFoundError('Paper is not assigned to this reviewer', 'QA_NOT_ASSIGNED');
  }
  return { paper: { ...(found.data as Record<string, any>), id: found.id }, assignments };
}

function sourceRevisionFromAsset(asset: { url?: string; publicId: string }, updatedAt?: string): string {
  const version = asset.url?.match(/\/v(\d+)\//)?.[1];
  return version ? `cloudinary:v${version}` : `${asset.publicId}:${updatedAt || 'unknown'}`;
}

async function loadSource(projectId: string, paperId: string): Promise<QualitySource> {
  const snapshot = await paperRef(projectId, paperId).get();
  if (!snapshot.exists) throw new NotFoundError('Paper not found', 'QA_PAPER_NOT_FOUND');
  const paper = await hydratePaper({ ...(snapshot.data() as Record<string, unknown>), id: paperId }) as Record<string, any>;
  if (paper.pdf?.processingStatus !== 'COMPLETED' || paper.pdf?.fullText?.status !== 'COMPLETED' || !paper.metadataFile?.publicId) {
    throw new ConflictError('Completed full-text source is required for QA evidence', 'QA_SOURCE_UNAVAILABLE');
  }
  const asset = paper.metadataFile as { publicId: string; url?: string; fileName?: string; deliveryType?: string };
  const url = paperArtifactDeliveryUrl({
    publicId: asset.publicId,
    fileName: asset.fileName || asset.publicId.split('/').pop() || 'fulltext.md',
    deliveryType: asset.deliveryType || 'upload',
  });
  let markdown: string;
  try {
    markdown = (await axios.get<string>(url, { responseType: 'text', timeout: 20000, maxContentLength: 20 * 1024 * 1024 })).data;
  } catch {
    throw new ConflictError('Could not load the QA full-text source', 'QA_SOURCE_FETCH_FAILED');
  }
  return {
    markdown,
    sourceAssetId: asset.publicId,
    sourceRevision: sourceRevisionFromAsset(asset, String(paper.updatedAt || '')),
    sourceHash: qualityQuoteHash(markdown),
  };
}

function criterionRefs(criteria: Array<QualityCriterion & { checklistId: string; checklistName: string }>): CriterionRef[] {
  return criteria.map((criterion) => ({ id: criterion.id, question: criterion.question }));
}

function storedAssessment(value: Record<string, any>, id: string): StoredAssessment {
  return {
    id,
    reviewerId: String(value.reviewerId || id),
    reviewerName: value.reviewerName ? String(value.reviewerName) : undefined,
    scores: value.scores && typeof value.scores === 'object' ? value.scores : {},
    totalScore: Number(value.totalScore) || 0,
    notes: value.notes ? String(value.notes) : undefined,
  };
}

async function assessmentsOf(projectId: string, paperId: string) {
  const snapshot = await paperRef(projectId, paperId).collection('qualityAssessments').get();
  return snapshot.docs.map((doc) => storedAssessment(doc.data(), doc.id));
}

function evidenceChecks(items: any[], criterionId: string, source?: QualitySource): string[] {
  if (!items.length) return ['EVIDENCE_MISSING'];
  if (!source) return ['EVIDENCE_SOURCE_UNAVAILABLE'];
  const checks = ['EVIDENCE_PRESENT'];
  for (const item of items) {
    try {
      validateQualityEvidence(item, criterionId, source);
    } catch {
      checks.push('EVIDENCE_INVALID_OR_UNBOUND');
      break;
    }
  }
  return checks;
}

function evidenceGaps(
  assessment: StoredAssessment | undefined,
  criteria: CriterionRef[],
  source: QualitySource,
  reviewerLabel: string,
): string[] {
  if (!assessment) return criteria.map((criterion) => `${reviewerLabel}:${criterion.id}:ASSESSMENT_MISSING`);
  return criteria.flatMap((criterion) => {
    const evidence = assessment.scores[criterion.id]?.evidence || [];
    if (!evidence.length) return [`${reviewerLabel}:${criterion.id}:EVIDENCE_MISSING`];
    try {
      evidence.forEach((item) => validateQualityEvidence(item, criterion.id, source));
      return [];
    } catch {
      return [`${reviewerLabel}:${criterion.id}:EVIDENCE_INVALID_OR_UNBOUND`];
    }
  });
}

async function buildComparison(req: AgentRequest, paperId: string) {
  leader(req);
  const { paper, assignments } = await assertPaperScope(req, paperId);
  const criteria = await criteriaOf(req.projectAccess!.projectId);
  if (!criteria.length) throw new ConflictError('Set up QA criteria before using the QA agent', 'QA_NO_CRITERIA');
  const [assessments, source] = await Promise.all([
    assessmentsOf(req.projectAccess!.projectId, paperId),
    loadSource(req.projectAccess!.projectId, paperId).catch(() => undefined),
  ]);
  const assigned = [...new Set(assignments.map((assignment) => assignment.userId))].slice(0, 2);
  const byReviewer = new Map(assessments.map((assessment) => [assessment.reviewerId, assessment]));
  const reviewer1 = byReviewer.get(assigned[0]);
  const reviewer2 = byReviewer.get(assigned[1]);
  const toItems = (assessment?: StoredAssessment) => new Map(Object.entries(assessment?.scores || {}));
  const r1Items = toItems(reviewer1);
  const r2Items = toItems(reviewer2);
  const fields = criteria.map((criterion) => {
    const left = r1Items.get(criterion.id) as any;
    const right = r2Items.get(criterion.id) as any;
    const leftValue = left ? (left.score >= 1 ? 0 : left.score <= 0 ? 1 : 2) : undefined;
    const rightValue = right ? (right.score >= 1 ? 0 : right.score <= 0 ? 1 : 2) : undefined;
    const status = leftValue === undefined || rightValue === undefined
      ? 'MISSING'
      : leftValue === rightValue ? 'AGREE' : 'CONFLICT';
    const checks = [
      status === 'AGREE' ? 'VALUE_EXACT_MATCH' : status === 'MISSING' ? 'VALUE_MISSING' : 'VALUE_DIFFERENCE',
      criterion.weight > 0 ? 'WEIGHT_VALID' : 'WEIGHT_INVALID',
      ...evidenceChecks(left?.evidence || [], criterion.id, source),
      ...evidenceChecks(right?.evidence || [], criterion.id, source),
    ];
    return {
      fieldId: criterion.id,
      fieldName: criterion.question,
      sectionName: criterion.checklistName,
      isRequired: true,
      weight: criterion.weight,
      reviewer1Value: leftValue,
      reviewer2Value: rightValue,
      reviewer1Score: left?.score,
      reviewer2Score: right?.score,
      reviewer1Comment: left?.comment,
      reviewer2Comment: right?.comment,
      reviewer1Evidence: left?.evidence || [],
      reviewer2Evidence: right?.evidence || [],
      status,
      recommendedValue: status === 'AGREE' ? leftValue : undefined,
      checks,
      reason: status === 'AGREE' ? 'Both reviewers selected the same answer.'
        : status === 'MISSING' ? 'One or both reviewer assessments are incomplete.'
          : 'Reviewer answers differ; the leader must resolve the criterion.',
    };
  });
  const hasConflict = fields.some((field) => field.status !== 'AGREE');
  const evidenceBlocked = fields.some((field) => field.checks.some((check) =>
    ['EVIDENCE_MISSING', 'EVIDENCE_INVALID_OR_UNBOUND', 'EVIDENCE_SOURCE_UNAVAILABLE'].includes(check)));
  const analysisStatus = hasConflict ? 'CONFLICT' : evidenceBlocked ? 'BLOCKED' : 'READY';
  return {
    taskId: `qa:${req.projectAccess!.projectId}:${paperId}`,
    projectId: req.projectAccess!.projectId,
    paperId,
    paper: { id: paperId, title: paper.title || paperId, authors: paper.authors || [], year: paper.year || null },
    role: 'LEADER',
    source: source ? {
      sourceAssetId: source.sourceAssetId,
      sourceRevision: source.sourceRevision,
      sourceHash: source.sourceHash,
    } : { status: 'UNAVAILABLE' },
    reviewerStatuses: assigned.map((reviewerId, index) => {
      const assessment = byReviewer.get(reviewerId);
      return {
        slot: index === 0 ? 'R1' : 'R2', reviewerId, submitted: Boolean(assessment),
        completion: calculateReviewerCompletion(assessment, criterionRefs(criteria)),
      };
    }),
    analysis: {
      schemaVersion: 'quality-consensus-v1',
      status: analysisStatus,
      summary: hasConflict
        ? 'Reviewer assessments require leader comparison or resolution.'
        : evidenceBlocked
          ? 'Reviewer assessments agree on values, but every criterion must have valid source-bound evidence before resolution.'
          : 'Reviewer assessments agree on every criterion.',
      generatedAt: new Date().toISOString(),
      fields,
    },
    reviewerSubmissions: [reviewer1, reviewer2].filter(Boolean),
  };
}

async function validateAssessmentInput(projectId: string, paperId: string, input: DecisionInput, requireComplete: boolean) {
  const criteria = await criteriaOf(projectId);
  if (!criteria.length) throw new ConflictError('Set up QA criteria before submitting a QA assessment', 'QA_NO_CRITERIA');
  const source = await loadSource(projectId, paperId);
  const known = new Set(criteria.map((criterion) => criterion.id));
  const seen = new Set<string>();
  for (const item of input.decisionItems) {
    if (!known.has(item.qualityCriterionId)) throw new BadRequestError(`Unknown QA criterion ${item.qualityCriterionId}`, 'UNKNOWN_CRITERION');
    if (seen.has(item.qualityCriterionId)) throw new BadRequestError(`Criterion ${item.qualityCriterionId} is duplicated`, 'DUPLICATE_CRITERION');
    seen.add(item.qualityCriterionId);
    for (const evidence of item.evidence || []) validateQualityEvidence(evidence, item.qualityCriterionId, source);
  }
  const missing = criteria.map((criterion) => criterion.id).filter((id) => !seen.has(id));
  if (requireComplete && missing.length) throw new ConflictError(`QA assessment is missing criteria: ${missing.join(', ')}`, 'QA_CRITERIA_INCOMPLETE');
  return { criteria, source, missing };
}

async function readDraft(req: AgentRequest, paperId: string, reviewerId: string): Promise<AgentQualityDraft | null> {
  const snapshot = await draftRef(req.projectAccess!.projectId, paperId, reviewerId).get();
  return snapshot.exists ? snapshot.data() as AgentQualityDraft : null;
}

async function issueChallenge(req: AgentRequest, paperId: string, action: QualityChallenge['action'], payload: Record<string, unknown>) {
  const id = randomUUID();
  const record: QualityChallenge = {
    id, action, projectId: req.projectAccess!.projectId, paperId, agentId: req.agent!.id,
    ...(req.projectAccess!.reviewerId ? { reviewerId: req.projectAccess!.reviewerId } : {}),
    payload, payloadDigest: digest(payload), expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  };
  await challengeRef(record.projectId, paperId, id).set(record);
  return { challengeId: id, payloadDigest: record.payloadDigest, expiresAt: record.expiresAt };
}

async function consumeChallenge(req: AgentRequest, paperId: string, input: z.infer<typeof challengeSubmitSchema>, action: QualityChallenge['action']) {
  const snapshot = await challengeRef(req.projectAccess!.projectId, paperId, input.challengeId).get();
  if (!snapshot.exists) throw new ConflictError('QA submit challenge was not found or has expired', 'QA_CHALLENGE_INVALID');
  const challenge = snapshot.data() as QualityChallenge;
  if (challenge.action !== action || challenge.agentId !== req.agent!.id
    || challenge.projectId !== req.projectAccess!.projectId
    || (challenge.reviewerId || undefined) !== (req.projectAccess!.reviewerId || undefined)
    || challenge.payloadDigest !== input.payloadDigest
    || challenge.usedAt || Date.parse(challenge.expiresAt) <= Date.now()) {
    throw new ConflictError('QA submit challenge is invalid, stale, or already used', 'QA_CHALLENGE_INVALID');
  }
  return challenge;
}

async function resolutionReady(req: AgentRequest, paperId: string) {
  const { assignments } = await assertPaperScope(req, paperId);
  const criteria = criterionRefs(await criteriaOf(req.projectAccess!.projectId));
  const assessments = await assessmentsOf(req.projectAccess!.projectId, paperId);
  const reviewerIds = [...new Set(assignments.map((assignment) => assignment.userId))].slice(0, 2);
  const completed = reviewerIds.filter((reviewerId) => calculateReviewerCompletion(
    assessments.find((assessment) => assessment.reviewerId === reviewerId), criteria) === 100);
  if (reviewerIds.length < 2 || completed.length < 2) {
    throw new ConflictError('Both assigned reviewers must submit complete QA assessments first', 'QA_REVIEWERS_REQUIRED');
  }
  const source = await loadSource(req.projectAccess!.projectId, paperId);
  const reviewer1 = assessments.find((assessment) => assessment.reviewerId === reviewerIds[0]);
  const reviewer2 = assessments.find((assessment) => assessment.reviewerId === reviewerIds[1]);
  const missingEvidence = [
    ...evidenceGaps(reviewer1, criteria, source, 'R1'),
    ...evidenceGaps(reviewer2, criteria, source, 'R2'),
  ];
  if (missingEvidence.length) {
    throw new ConflictError(
      `Every reviewer criterion requires exact quote/source-bound evidence before QA resolution: ${missingEvidence.slice(0, 20).join(', ')}`,
      'QA_EVIDENCE_REQUIRED',
    );
  }
  return { assignments, assessments, reviewerIds, source };
}

router.get('/context', wrap(async (req, res) => {
  const projectId = req.projectAccess!.projectId;
  const process = await new QualityPhaseService().getProcess(toProcessId(projectId), projectId);
  const strategies = await new QualityStrategyService().listStrategyDtos(projectId);
  const assignments = await new QualityAssignmentService().listAssignments(projectId);
  const visible = req.projectAccess!.reviewerId
    ? assignments.filter((assignment) => assignment.userId === req.projectAccess!.reviewerId)
    : assignments;
  send(res, {
    profileScope: req.projectAccess!.reviewerId ? 'REVIEWER' : 'LEADER',
    capabilities: req.projectAccess!.agentCapabilities || [],
    project: { id: projectId, name: req.projectAccess!.projectName },
    process, strategies, assignments: visible,
  });
}));

router.get('/strategy', wrap(async (req, res) => {
  send(res, { projectId: req.projectAccess!.projectId, strategies: await new QualityStrategyService().listStrategyDtos(req.projectAccess!.projectId) });
}));

router.get('/source/:paperId', wrap(async (req, res) => {
  await assertPaperScope(req, req.params.paperId);
  const source = await loadSource(req.projectAccess!.projectId, req.params.paperId);
  send(res, { sourceAssetId: source.sourceAssetId, sourceRevision: source.sourceRevision, sourceHash: source.sourceHash, markdown: source.markdown });
}));

router.get('/tasks', wrap(async (req, res) => {
  const projectId = req.projectAccess!.projectId;
  const assignments = await new QualityAssignmentService().listAssignments(projectId);
  const visible = req.projectAccess!.reviewerId ? assignments.filter((assignment) => assignment.userId === req.projectAccess!.reviewerId) : assignments;
  const paperIds = [...new Set(visible.map((assignment) => assignment.paperId))];
  const criteria = criterionRefs(await criteriaOf(projectId));
  const items = await Promise.all(paperIds.map(async (paperId) => {
    const paper = await eligiblePaper(projectId, paperId);
    const records = await assessmentsOf(projectId, paperId);
    const paperAssignments = (req.projectAccess!.reviewerId ? visible : assignments)
      .filter((assignment) => assignment.paperId === paperId);
    const assigned = [...new Set(paperAssignments.map((assignment) => assignment.userId))].slice(0, 2);
    const visibleRecords = req.projectAccess!.reviewerId ? records.filter((record) => record.reviewerId === req.projectAccess!.reviewerId) : records.filter((record) => assigned.includes(record.reviewerId));
    return {
      taskId: `qa:${projectId}:${paperId}`, paperId, paperTitle: (paper.data as any).title || paperId,
      status: isResolutionFinal((paper.data as any).qualityResolution) ? 'RESOLVED' : 'OPEN',
      reviewerStatuses: assigned.map((reviewerId, index) => {
        const record = records.find((candidate) => candidate.reviewerId === reviewerId);
        return {
          slot: req.projectAccess!.reviewerId ? 'SELF' : index === 0 ? 'R1' : 'R2',
          reviewerId,
          submitted: Boolean(record),
          completion: calculateReviewerCompletion(record, criteria),
        };
      }),
      assessments: visibleRecords.map((record) => ({ reviewerId: record.reviewerId, submitted: true, completion: calculateReviewerCompletion(record, criteria), totalScore: record.totalScore })),
      resolution: (paper.data as any).qualityResolution || null,
    };
  }));
  send(res, { projectId, role: req.projectAccess!.reviewerId ? 'REVIEWER' : 'LEADER', count: items.length, items });
}));

router.get('/papers/:paperId/assessment', wrap(async (req, res) => {
  const reviewerId = req.projectAccess!.reviewerId ? reviewerIdOf(req) : null;
  await assertPaperScope(req, req.params.paperId);
  const criteria = criterionRefs(await criteriaOf(req.projectAccess!.projectId));
  const records = await new QualityService().listDecisions(req.projectAccess!.projectId, req.params.paperId, { userId: reviewerId || '', isOwner: !reviewerId });
  const draft = reviewerId ? await readDraft(req, req.params.paperId, reviewerId) : null;
  send(res, { taskId: `qa:${req.projectAccess!.projectId}:${req.params.paperId}`, role: reviewerId ? 'REVIEWER' : 'LEADER', criteria, draft, assessments: records });
}));

router.put('/papers/:paperId/assessment/draft', wrap(async (req, res) => {
  const reviewerId = reviewerIdOf(req);
  await assertPaperScope(req, req.params.paperId);
  const input = parse(assessmentSchema, req.body);
  const { source } = await validateAssessmentInput(req.projectAccess!.projectId, req.params.paperId, input, false);
  const reference = draftRef(req.projectAccess!.projectId, req.params.paperId, reviewerId);
  const current = await reference.get();
  const currentVersion = current.exists ? Number(current.data()?.version) || 0 : 0;
  const now = new Date().toISOString();
  const draft: AgentQualityDraft = {
    projectId: req.projectAccess!.projectId, paperId: req.params.paperId, reviewerId,
    version: currentVersion + 1, status: 'DRAFT', notes: input.notes,
    decisionItems: input.decisionItems, source: { sourceAssetId: source.sourceAssetId, sourceRevision: source.sourceRevision, sourceHash: source.sourceHash },
    createdAt: current.exists ? String(current.data()?.createdAt || now) : now, updatedAt: now,
  };
  await reference.set(draft);
  send(res, { draft, canonicalAssessmentUntouched: true }, 200);
}));

router.post('/papers/:paperId/assessment/check', wrap(async (req, res) => {
  const reviewerId = reviewerIdOf(req);
  await assertPaperScope(req, req.params.paperId);
  const draft = await readDraft(req, req.params.paperId, reviewerId);
  if (!draft) throw new NotFoundError('QA assessment draft not found', 'QA_DRAFT_NOT_FOUND');
  try {
    const { missing } = await validateAssessmentInput(req.projectAccess!.projectId, req.params.paperId, draft, true);
    send(res, { status: missing.length ? 'BLOCK' : 'PASS', draftVersion: draft.version, missingCriteria: missing, checks: ['VALUE_VALID', 'EVIDENCE_SOURCE_BOUND', 'ALL_CRITERIA_ANSWERED'] });
  } catch (error) {
    if (error instanceof ConflictError || error instanceof BadRequestError) {
      send(res, { status: 'BLOCK', draftVersion: draft.version, code: error.code, message: error.message, checks: ['BLOCKED'] });
      return;
    }
    throw error;
  }
}));

router.post('/papers/:paperId/assessment/submit-challenge', wrap(async (req, res) => {
  const reviewerId = reviewerIdOf(req);
  await assertPaperScope(req, req.params.paperId);
  const draft = await readDraft(req, req.params.paperId, reviewerId);
  if (!draft) throw new NotFoundError('QA assessment draft not found', 'QA_DRAFT_NOT_FOUND');
  await validateAssessmentInput(req.projectAccess!.projectId, req.params.paperId, draft, true);
  send(res, await issueChallenge(req, req.params.paperId, 'ASSESSMENT_SUBMIT', { version: draft.version, decisionItems: draft.decisionItems, notes: draft.notes }));
}));

router.post('/papers/:paperId/assessment/submit', wrap(async (req, res) => {
  const reviewerId = reviewerIdOf(req);
  await assertPaperScope(req, req.params.paperId);
  const input = parse(challengeSubmitSchema, req.body);
  const receipt = receiptRef(req.projectAccess!.projectId, req.params.paperId, req.agent!.id, 'ASSESSMENT_SUBMIT', input.idempotencyKey);
  const existingReceipt = await receipt.get();
  if (existingReceipt.exists) return send(res, existingReceipt.data()?.result);
  const challenge = await consumeChallenge(req, req.params.paperId, input, 'ASSESSMENT_SUBMIT');
  const draft = await readDraft(req, req.params.paperId, reviewerId);
  if (!draft || digest({ version: draft.version, decisionItems: draft.decisionItems, notes: draft.notes }) !== challenge.payloadDigest) {
    throw new ConflictError('QA draft changed after the submit challenge was issued', 'QA_DRAFT_CHANGED');
  }
  await validateAssessmentInput(req.projectAccess!.projectId, req.params.paperId, draft, true);
  const decision = await new QualityService().saveDecision(req.projectAccess!.projectId, req.params.paperId, reviewerId, {
    notes: draft.notes,
    decisionItems: draft.decisionItems,
  } as DecisionInput);
  const result = { status: 'SUBMITTED', taskId: `qa:${req.projectAccess!.projectId}:${req.params.paperId}`, assessment: decision };
  await receipt.set({ result, createdAt: new Date().toISOString() });
  await challengeRef(req.projectAccess!.projectId, req.params.paperId, challenge.id).update({ usedAt: new Date().toISOString() });
  await draftRef(req.projectAccess!.projectId, req.params.paperId, reviewerId).update({ status: 'SUBMITTED', submittedAt: new Date().toISOString() });
  await recordQaAudit(req.projectAccess!.projectId, req.agent!.id, 'Submitted agent quality assessment', decision.id, { paperId: req.params.paperId, reviewerId });
  send(res, result);
}));

router.get('/papers/:paperId/consensus', wrap(async (req, res) => {
  send(res, await buildComparison(req, req.params.paperId));
}));

router.put('/papers/:paperId/resolution-draft', wrap(async (req, res) => {
  leader(req);
  await assertPaperScope(req, req.params.paperId);
  const input = parse(resolutionDraftSchema, req.body);
  const reference = resolutionDraftRef(req.projectAccess!.projectId, req.params.paperId, req.agent!.id);
  const current = await reference.get();
  const version = (Number(current.data()?.version) || 0) + 1;
  const draft = { projectId: req.projectAccess!.projectId, paperId: req.params.paperId, version, status: 'DRAFT', ...input, updatedAt: new Date().toISOString() };
  await reference.set(draft);
  send(res, { status: 'DRAFT_SAVED', resolutionDraft: draft });
}));

router.post('/papers/:paperId/resolution/submit-challenge', wrap(async (req, res) => {
  leader(req);
  await resolutionReady(req, req.params.paperId);
  const input = parse(resolutionChallengeSchema, req.body);
  send(res, await issueChallenge(req, req.params.paperId, 'RESOLUTION_SUBMIT', input));
}));

router.post('/papers/:paperId/resolution', wrap(async (req, res) => {
  requireCapability(req, 'quality:submit-resolution');
  leader(req);
  await resolutionReady(req, req.params.paperId);
  const input = parse(challengeSubmitSchema, req.body);
  const receipt = receiptRef(req.projectAccess!.projectId, req.params.paperId, req.agent!.id, 'RESOLUTION_SUBMIT', input.idempotencyKey);
  const existingReceipt = await receipt.get();
  if (existingReceipt.exists) {
    const storedResult = existingReceipt.data()?.result as {
      resolution?: { id?: string; resolvedAt?: string; finalDecision?: number };
    } | undefined;
    const currentPaper = await paperRef(req.projectAccess!.projectId, req.params.paperId).get();
    const currentResolution = currentPaper.data()?.qualityResolution as {
      id?: string; resolvedAt?: string; finalDecision?: number;
    } | undefined;

    // A receipt can outlive a Leader Reopen. Never replay an old success when
    // the official resolution was removed, or when the paper was resolved
    // again with different data.
    const receiptMatchesCurrentResolution =
      isResolutionFinal(currentResolution)
      && storedResult?.resolution?.id === currentResolution?.id
      && storedResult?.resolution?.resolvedAt === currentResolution?.resolvedAt
      && storedResult?.resolution?.finalDecision === currentResolution?.finalDecision;

    if (receiptMatchesCurrentResolution) return send(res, storedResult);
    if (!isResolutionFinal(currentResolution)) {
      await receipt.delete();
    } else {
      throw new ConflictError(
        'This paper already has a different official resolution; reopen it before submitting another one',
        'QA_PAPER_RESOLVED',
      );
    }
  }
  const challenge = await consumeChallenge(req, req.params.paperId, input, 'RESOLUTION_SUBMIT');
  const payload = parse(resolutionChallengeSchema, challenge.payload);
  const resolution = await new QualityResolutionService().resolvePaper(req.projectAccess!.projectId, req.params.paperId, payload, req.agent!.id, 'create');
  const result = { status: 'OFFICIAL_RESOLUTION_SUBMITTED', official: true, resolution };
  await receipt.set({ result, createdAt: new Date().toISOString() });
  await challengeRef(req.projectAccess!.projectId, req.params.paperId, challenge.id).update({ usedAt: new Date().toISOString() });
  await recordQaAudit(req.projectAccess!.projectId, req.agent!.id, 'Submitted official agent quality resolution', resolution.id, { paperId: req.params.paperId, finalDecision: resolution.finalDecision });
  send(res, result);
}));

router.post('/start', wrap(async (req, res) => {
  leader(req);
  const result = await new QualityPhaseService().start(toProcessId(req.projectAccess!.projectId), req.projectAccess!.projectId);
  send(res, result);
}));

router.post('/complete', wrap(async (req, res) => {
  leader(req);
  parse(completeSchema, req.body);
  const result = await new QualityPhaseService().complete(toProcessId(req.projectAccess!.projectId), req.projectAccess!.projectId);
  await recordQaAudit(req.projectAccess!.projectId, req.agent!.id, 'Completed quality assessment phase via agent', toProcessId(req.projectAccess!.projectId));
  send(res, result);
}));

export default router;
