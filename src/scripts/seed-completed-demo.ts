import { db } from '../config/firebase.js';
import type { CollectionReference, DocumentReference } from 'firebase-admin/firestore';
import { papersForProject } from '../modules/papers/paper-collection.js';
import { toProcessId as synthesisProcessId } from '../modules/synthesis/synthesis-ids.js';

const SOURCE_PROJECT_ID = 'phase_b_ui_step_4_synthesis';
const PROJECT_ID = 'proj_completed_slr_demo';
const SOURCE_MARKER = 'phase-b-ui-steps-v1-4';
const DEMO_MARKER = 'completed-slr-demo-v1';
const now = new Date().toISOString();

const rewriteString = (value: string, replacements: Map<string, string>): string => {
  let result = value;
  for (const [from, to] of replacements) result = result.split(from).join(to);
  return result;
};

function rewriteValue(value: unknown, replacements: Map<string, string>): unknown {
  if (typeof value === 'string') return rewriteString(value, replacements);
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, replacements));
  if (!value || typeof value !== 'object') return value;

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    rewriteString(key, replacements),
    rewriteValue(child, replacements),
  ]));
}

async function copyDocument(
  sourceRef: DocumentReference,
  targetRef: DocumentReference,
  replacements: Map<string, string>,
  rootData?: Record<string, unknown>,
): Promise<void> {
  const snapshot = await sourceRef.get();
  if (!snapshot.exists) return;
  const data = rootData ?? rewriteValue(snapshot.data(), replacements) as Record<string, unknown>;
  await targetRef.set(data);

  for (const sourceCollection of await sourceRef.listCollections()) {
    const targetCollection = targetRef.collection(rewriteString(sourceCollection.id, replacements));
    await copyCollection(sourceCollection, targetCollection, replacements);
  }
}

async function copyCollection(
  sourceCollection: CollectionReference,
  targetCollection: CollectionReference,
  replacements: Map<string, string>,
): Promise<void> {
  const snapshot = await sourceCollection.get();
  for (const sourceDocument of snapshot.docs) {
    const targetId = rewriteString(sourceDocument.id, replacements);
    await copyDocument(sourceDocument.ref, targetCollection.doc(targetId), replacements);
  }
}

async function main(): Promise<void> {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Refusing to seed: FIRESTORE_EMULATOR_HOST is required.');
  }

  const sourceRef = db.collection('projects').doc(SOURCE_PROJECT_ID);
  const sourceSnapshot = await sourceRef.get();
  if (!sourceSnapshot.exists) throw new Error(`Source project ${SOURCE_PROJECT_ID} is missing.`);
  const sourceMarker = (sourceSnapshot.data()?.demoWalkthrough as { key?: string } | undefined)?.key;
  if (sourceMarker !== SOURCE_MARKER) {
    throw new Error(`Source project ${SOURCE_PROJECT_ID} is not the expected Step 4 demo; refusing to copy it.`);
  }

  const targetRef = db.collection('projects').doc(PROJECT_ID);
  const existing = await targetRef.get();
  if (existing.exists) {
    const existingMarker = (existing.data()?.demoWalkthrough as { key?: string } | undefined)?.key;
    if (existingMarker !== DEMO_MARKER) {
      throw new Error(`Project ${PROJECT_ID} already exists and is not owned by this seed; refusing to overwrite it.`);
    }
    const existingPapers = await papersForProject(targetRef).get();
    for (const paper of existingPapers.docs) await db.recursiveDelete(paper.ref);
    await db.recursiveDelete(targetRef);
  }

  const sourcePapers = await papersForProject(SOURCE_PROJECT_ID).get();
  const replacements = new Map<string, string>([
    [SOURCE_PROJECT_ID, PROJECT_ID],
    [SOURCE_MARKER, DEMO_MARKER],
    ...sourcePapers.docs.map((paper): [string, string] => [paper.id, `${PROJECT_ID}_${paper.id}`]),
  ]);
  const sourceData = sourceSnapshot.data() ?? {};
  const rewritten = rewriteValue(sourceData, replacements) as Record<string, unknown>;
  const completePhase = (phaseName: string) => {
    const prior = rewritten[phaseName] && typeof rewritten[phaseName] === 'object'
      ? rewritten[phaseName] as Record<string, unknown>
      : {};
    return { ...prior, status: 2, statusText: 'Completed', startedAt: prior.startedAt || sourceData.createdAt || now, completedAt: now, updatedAt: now };
  };

  const rootData = {
    ...rewritten,
    id: PROJECT_ID,
    code: 'COMPLETEDDEMO',
    name: 'DEMO COMPLETED - LLM-assisted Software Engineering SLR',
    title: 'DEMO COMPLETED - LLM-assisted Software Engineering SLR',
    description: 'DEMO ONLY: fully populated completed project for testing all SLR workflow screens. Scores, decisions, extraction, and synthesis are illustrative.',
    status: 'COMPLETED',
    statusText: 'Completed',
    identification: completePhase('identification'),
    studySelection: completePhase('studySelection'),
    dataExtraction: completePhase('dataExtraction'),
    qualityAssessment: completePhase('qualityAssessment'),
    synthesis: completePhase('synthesis'),
    completedAt: now,
    updatedAt: now,
    demoWalkthrough: {
      key: DEMO_MARKER,
      sourceProjectId: SOURCE_PROJECT_ID,
      warning: 'DEMO ONLY: copied illustrative records; do not use as research results or manuscript evidence.',
      createdAt: now,
    },
  };

  await copyDocument(sourceRef, targetRef, replacements, rootData);
  for (const sourcePaper of sourcePapers.docs) {
    const targetPaperId = rewriteString(sourcePaper.id, replacements);
    await copyDocument(sourcePaper.ref, db.collection('papers').doc(targetPaperId), replacements);
  }

  const findings = await targetRef.collection('synthesisFindings').get();
  if (findings.empty) throw new Error('The Step 4 source has no synthesis findings to finalize.');
  for (const finding of findings.docs) {
    await finding.ref.set({ status: 'Finalized', modifiedAt: now, demoMarker: DEMO_MARKER }, { merge: true });
  }

  const protocol = await targetRef.collection('protocol').doc('main').get();
  const questions = Array.isArray(protocol.data()?.researchQuestions)
    ? protocol.data()!.researchQuestions as Array<{ id?: unknown }>
    : [];
  const questionIds = questions.flatMap((question) => typeof question.id === 'string' ? [question.id] : []);
  await targetRef.collection('synthesisStrategies').doc('completed-demo-strategy').set({
    synthesisStrategyId: 'completed-demo-strategy',
    synthesisProcessId: synthesisProcessId(PROJECT_ID),
    synthesisType: 'NarrativeThematic',
    description: 'DEMO ONLY: completed narrative thematic synthesis plan for UI and workflow testing.',
    targetResearchQuestionIds: questionIds,
    dataGroupingPlan: 'Group synthetic findings by study design, reported outcome, and limitations.',
    sensitivityAnalysisPlan: 'Illustrative only: compare the displayed conclusion with and without low-scoring studies.',
    status: 'Completed',
    createdAt: now,
    updatedAt: now,
    demoMarker: DEMO_MARKER,
  });

  console.log(JSON.stringify({
    projectId: PROJECT_ID,
    status: 'COMPLETED',
    papers: sourcePapers.size,
    phasesCompleted: ['Identification', 'Study Selection', 'Data Extraction', 'Quality Assessment', 'Synthesis'],
    synthesisFindingsFinalized: findings.size,
    note: 'All records are illustrative development fixtures; no PDF or full-text corpus is required.',
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
