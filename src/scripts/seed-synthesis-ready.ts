import { createHash } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import { db } from '../config/firebase.js';
import { normalizeProjectRole } from '../middleware/role.middleware.js';
import { listEligiblePapers } from '../modules/quality-assessment/quality-eligibility.js';
import { averageScore, buildResolutionId, decideByThreshold, requiredScore } from '../modules/quality-assessment/quality-resolution.js';
import { isResolutionFinal } from '../modules/quality-assessment/quality-dashboard.js';
import { QA_COMPLETED_STATUS } from '../modules/quality-assessment/quality-project.js';
import { toProcessId } from '../modules/quality-assessment/quality-strategy.js';
import { buildStandardExtractionTemplate } from '../modules/data-extraction/extraction.templates.js';
import {
  buildExtractionCitation,
  extractionTemplateVersionRef,
  readExtractionTemplate,
} from '../modules/data-extraction/extraction.persistence.js';
import { indexExtractionFields, validateExtractionValues } from '../modules/data-extraction/extraction.workflow.shared.js';
import type { ExtractionField, ExtractionTemplate } from '../modules/data-extraction/extraction.types.js';
import { hydratePaper } from '../modules/papers/paper-assets.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
/**
 * Dev helper: bring a project to the state Synthesis expects, without running Study Selection,
 * Quality Assessment and Data Extraction by hand. Everything is derived from what the project
 * already holds: its INCLUDED papers, its REVIEWER members, its extraction template (the standard
 * template is created only when the project has none) and its quality assessments.
 *
 * For every included paper it writes an assignment, two submitted reviewer records and a completed
 * consensus record, resolves the papers that have quality assessments, and marks Study Selection,
 * Quality Assessment and Data Extraction as Completed. Synthesis is left untouched.
 *
 * Usage: npx tsx src/scripts/seed-synthesis-ready.ts <projectId> [passPercentage]
 * Safe to run more than once.
 */
const projectId = process.argv[2];
const passPercentage = Number(process.argv[3] ?? 50);

const COMPLETED = { status: 2, statusText: 'Completed' } as const;
const REVIEWERS_PER_PAPER = 2;
const TEXT = 0;
const INTEGER = 1;
const DECIMAL = 2;
const BOOLEAN = 3;
const SINGLE_OPTION = 4;
const MULTI_OPTION = 5;
const INTEGER_RANGE = 100;
const DECIMAL_SCALE = 10;

/** Stable pseudo-random number for a paper/field pair, so reruns write the same values. */
const hashOf = (...parts: string[]): number =>
  createHash('sha256').update(parts.join('|')).digest().readUInt32BE(0);

const sentencesOf = (text: string): string[] =>
  text.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter(Boolean);

/** A value of the right type for a field, taken from the paper itself where the type allows it. */
const valueFor = (field: ExtractionField, paper: Record<string, unknown>, paperId: string): Record<string, unknown> => {
  const seed = hashOf(paperId, field.fieldId ?? field.name);
  const options = field.options.map((option) => option.optionId).filter((id): id is string => Boolean(id));
  switch (field.fieldType) {
    case INTEGER:
      return { numericValue: seed % INTEGER_RANGE };
    case DECIMAL:
      return { numericValue: (seed % (INTEGER_RANGE * DECIMAL_SCALE)) / DECIMAL_SCALE };
    case BOOLEAN:
      return { booleanValue: seed % 2 === 0 };
    case SINGLE_OPTION:
      return { optionId: options[seed % options.length] };
    case MULTI_OPTION: {
      const chosen = options.filter((_, index) => (seed >> index) & 1);
      return { optionIds: chosen.length ? chosen : [options[seed % options.length]] };
    }
    case TEXT:
    default: {
      const abstractSentences = sentencesOf(typeof paper.abstract === 'string' ? paper.abstract : '');
      const title = typeof paper.title === 'string' ? paper.title : paperId;
      return { stringValue: abstractSentences.length ? abstractSentences[seed % abstractSentences.length] : title };
    }
  }
};

const main = async () => {
  if (!projectId) {
    throw new Error('Usage: seed-synthesis-ready.ts <projectId> [passPercentage]');
  }
  if (!Number.isFinite(passPercentage)) {
    throw new Error('passPercentage must be a number');
  }

  const projectRef = db.collection('projects').doc(projectId);
  if (!(await projectRef.get()).exists) {
    throw new Error(`Project ${projectId} does not exist`);
  }

  const papers = await listEligiblePapers(projectRef);
  if (papers.length === 0) {
    throw new Error('Project has no included papers; run seed-qa-test-papers.ts first');
  }

  const members = await projectRef.collection('members').get();
  const reviewerIds = members.docs
    .filter((member) => normalizeProjectRole(member.data().role) === 'REVIEWER')
    .map((member) => member.id)
    .sort();
  if (reviewerIds.length < REVIEWERS_PER_PAPER) {
    throw new Error(`Project needs at least ${REVIEWERS_PER_PAPER} REVIEWER members, found ${reviewerIds.length}`);
  }
  const assignedReviewers = reviewerIds.slice(0, REVIEWERS_PER_PAPER) as [string, string];
  const leaderSnapshot = (await projectRef.get()).data() ?? {};
  const assignedBy = String(leaderSnapshot.ownerId ?? assignedReviewers[0]);

  const template = await ensureTemplate(projectRef, projectId);
  const fields = [...indexExtractionFields(template)].map(([, context]) => context.field);
  const now = new Date().toISOString();

  for (const { id: paperId, data } of papers) {
    const paperRef = papersForProject(projectRef).doc(paperId);
    const paper = await hydratePaper(data);
    const citation = buildExtractionCitation(paper as Record<string, unknown>);
    const values = Object.fromEntries(
      fields.filter((field) => field.fieldId).map((field) => [field.fieldId as string, valueFor(field, paper as Record<string, unknown>, paperId)]),
    );
    validateExtractionValues(template, values, true);

    await projectRef.collection('extractionAssignments').doc(paperId).set({
      projectId,
      paperId,
      reviewerIds: assignedReviewers,
      templateId: template.templateId,
      templateVersion: template.version,
      version: 1,
      assignedBy,
      assignedAt: now,
      updatedAt: now,
    });

    const recordBase = { projectId, paperId, templateId: template.templateId, templateVersion: template.version, citation, version: 1, createdAt: now, updatedAt: now };
    for (const reviewerId of assignedReviewers) {
      await paperRef.collection('extractionRecords').doc(reviewerId).set({
        ...recordBase, id: reviewerId, reviewerId, draftValues: values, values, status: 'SUBMITTED', submittedAt: now,
      });
    }
    await paperRef.collection('extractionRecords').doc('consensus').set({
      ...recordBase, id: 'consensus', reviewerIds: assignedReviewers, values, findings: [], status: 'COMPLETED', completedAt: now,
    });
  }

  const resolved = await resolveAssessedPapers(projectRef, projectId, papers.map(({ id }) => id), assignedBy, now);

  await projectRef.set({
    studySelection: { ...COMPLETED, completedAt: now, updatedAt: now },
    qualityAssessment: { status: QA_COMPLETED_STATUS, statusText: COMPLETED.statusText, completedAt: now, updatedAt: now },
    dataExtraction: { ...COMPLETED, completedAt: now, updatedAt: now },
  }, { merge: true });

  console.log(JSON.stringify({
    projectId,
    templateId: template.templateId,
    extractedPapers: papers.map(({ id }) => id),
    reviewers: assignedReviewers,
    qualityResolved: resolved,
    phasesCompleted: ['studySelection', 'qualityAssessment', 'dataExtraction'],
  }, null, 2));
};

/** The project's own extraction template when it has one; otherwise the standard template. */
async function ensureTemplate(projectRef: DocumentReference, id: string): Promise<ExtractionTemplate> {
  const existing = await projectRef.collection('extractionTemplates').get();
  if (!existing.empty) {
    const [first] = existing.docs.sort((a, b) => a.id.localeCompare(b.id));
    const template = readExtractionTemplate(id, first.id, first.data());
    const versionRef = extractionTemplateVersionRef(first.ref, template.version);
    if (!(await versionRef.get()).exists) await versionRef.set(template);
    return template;
  }
  const standard = buildStandardExtractionTemplate(id);
  const templateRef = projectRef.collection('extractionTemplates').doc(standard.templateId);
  await templateRef.set(standard);
  await extractionTemplateVersionRef(templateRef, standard.version).set(standard);
  return standard;
}

/** Gives a verdict to included papers that reviewers assessed and that have none yet. */
async function resolveAssessedPapers(
  projectRef: DocumentReference,
  id: string,
  paperIds: string[],
  resolvedBy: string,
  now: string,
): Promise<string[]> {
  const resolved: string[] = [];
  for (const paperId of paperIds) {
    const paperRef = papersForProject(projectRef).doc(paperId);
    const [paper, assessments] = await Promise.all([paperRef.get(), paperRef.collection('qualityAssessments').get()]);
    if (assessments.empty || isResolutionFinal(paper.data()?.qualityResolution)) continue;

    const scores = assessments.docs.map((doc) => Number(doc.data().totalScore) || 0);
    const maxScore = Math.max(...assessments.docs.map((doc) => Number(doc.data().maxScore) || 0));
    const finalScore = averageScore(scores);
    await paperRef.update({
      qualityResolution: {
        id: buildResolutionId(id, paperId),
        qualityAssessmentProcessId: toProcessId(id),
        paperId,
        finalDecision: decideByThreshold(finalScore, requiredScore(maxScore, { percentage: passPercentage })),
        finalScore,
        resolutionNotes: null,
        resolvedBy,
        resolvedByName: resolvedBy,
        resolvedAt: now,
        method: 'AUTO',
      },
      updatedAt: now,
    });
    resolved.push(paperId);
  }
  return resolved;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
