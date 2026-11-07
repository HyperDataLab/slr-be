import { FieldValue } from 'firebase-admin/firestore';
import type { CollectionReference, DocumentReference } from 'firebase-admin/firestore';
import { db } from '../config/firebase.js';
import { papersForProject } from '../modules/papers/paper-collection.js';

/**
 * Creates four isolated UI demo projects from the rich SLR artifacts demo.
 * Run `npm run seed:ui-demo` first. This script is emulator-only and only
 * rewrites its own project IDs when their demo marker matches. Pass `3` to
 * seed only the Quality Assessment project.
 */
const SOURCE_PROJECT_ID = 'proj_slr_artifacts_rich';
const SOURCE_DEMO_KEY = 'slr-artifacts-rich-v1';
const DEMO_KEY = 'phase-b-ui-steps-v1';
const now = new Date().toISOString();

const steps = [
  { number: 1, id: 'phase_b_ui_step_1_selection', title: 'Study Selection' },
  { number: 2, id: 'phase_b_ui_step_2_extraction', title: 'Data Extraction' },
  { number: 3, id: 'phase_b_ui_step_3_quality', title: 'Quality Assessment' },
  { number: 4, id: 'phase_b_ui_step_4_synthesis', title: 'Synthesis' },
] as const;
const requestedStep = process.argv[2] ? Number(process.argv[2]) : undefined;
if (requestedStep !== undefined && !steps.some((step) => step.number === requestedStep)) {
  throw new Error(`Unsupported Phase B demo step: ${process.argv[2]}. Choose 1, 2, 3, or 4.`);
}
const selectedSteps = requestedStep === undefined
  ? steps
  : steps.filter((step) => step.number === requestedStep);

type StatusText = 'NotStarted' | 'InProgress' | 'Completed';
type PhaseStatus = { status: 0 | 1 | 2; statusText: StatusText; startedAt?: string; completedAt?: string | null };

const phaseStatus = (statusText: StatusText): PhaseStatus => {
  const status = statusText === 'Completed' ? 2 : statusText === 'InProgress' ? 1 : 0;
  return {
    status,
    statusText,
    ...(statusText === 'NotStarted' ? {} : { startedAt: now }),
    ...(statusText === 'Completed' ? { completedAt: now } : { completedAt: null }),
  };
};

const statusesForStep = (step: number) => ({
  identification: phaseStatus('Completed'),
  studySelection: phaseStatus(step === 1 ? 'InProgress' : 'Completed'),
  dataExtraction: phaseStatus(step === 2 ? 'InProgress' : step > 2 ? 'Completed' : 'NotStarted'),
  qualityAssessment: phaseStatus(step === 3 ? 'InProgress' : step > 3 ? 'Completed' : 'NotStarted'),
  synthesis: phaseStatus(step === 4 ? 'InProgress' : 'NotStarted'),
});

const rewriteString = (value: string, replacements: Map<string, string>): string => {
  let result = value;
  for (const [from, to] of replacements) result = result.split(from).join(to);
  return result;
};

function rewriteValue(value: unknown, replacements: Map<string, string>): unknown {
  if (typeof value === 'string') return rewriteString(value, replacements);
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, replacements));
  if (!value || typeof value !== 'object') return value;

  // Preserve Firestore Timestamp, GeoPoint, and other SDK value instances.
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
) {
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
) {
  const snapshot = await sourceCollection.get();
  for (const sourceDocument of snapshot.docs) {
    const targetId = rewriteString(sourceDocument.id, replacements);
    await copyDocument(sourceDocument.ref, targetCollection.doc(targetId), replacements);
  }
}

async function clearProjectCollection(projectRef: DocumentReference, collectionName: string) {
  await db.recursiveDelete(projectRef.collection(collectionName));
}

async function removeNestedPaperCollection(projectRef: DocumentReference, collectionName: string) {
  const papers = await papersForProject(projectRef).get();
  for (const paper of papers.docs) {
    await db.recursiveDelete(paper.ref.collection(collectionName));
  }
}

async function trimDataAfterStep(projectRef: DocumentReference, step: number) {
  if (step < 2) {
    await clearProjectCollection(projectRef, 'extractionAssignments');
    await clearProjectCollection(projectRef, 'extractionTemplates');
    await removeNestedPaperCollection(projectRef, 'extractionRecords');
    await removeNestedPaperCollection(projectRef, 'extractionAuditLogs');
  }

  if (step < 3) {
    await clearProjectCollection(projectRef, 'qualityAssignments');
    await clearProjectCollection(projectRef, 'qualityTemplates');
    await removeNestedPaperCollection(projectRef, 'qualityAssessments');
    const papers = await papersForProject(projectRef).get();
    for (const paper of papers.docs) {
      await paper.ref.set({ qualityResolution: FieldValue.delete(), updatedAt: now }, { merge: true });
    }
  }

  if (step < 4) {
    for (const collectionName of ['synthesisThemes', 'synthesisFindings', 'synthesisStrategies', 'slrArtifactRuns', 'paperAiCrossAnalyses']) {
      await clearProjectCollection(projectRef, collectionName);
    }
    await removeNestedPaperCollection(projectRef, 'paperAiAnalyses');
  }
}

async function leaveOneItemInProgress(projectRef: DocumentReference, step: number) {
  const papers = await papersForProject(projectRef).get();
  if (step === 1) {
    const assigned = await projectRef.collection('reviewProcessPapers').get();
    const paperId = assigned.docs[0]?.id;
    const paper = paperId ? projectRef.collection('papers').doc(paperId) : undefined;
    if (!paper) throw new Error('The rich demo source has no assigned paper for Study Selection.');
    await paper.set({ status: 'SCREENING_TITLE_ABSTRACT', screeningStage: 'TITLE_ABSTRACT', isConflict: false, updatedAt: now }, { merge: true });
    const decisions = await paper.collection('screeningDecisions').get();
    for (const decision of decisions.docs) await decision.ref.delete();
  }

  if (step === 2) {
    const included = papers.docs.find((paper) => paper.data().status === 'INCLUDED');
    if (!included) throw new Error('The rich demo source has no included paper for Data Extraction.');
    const consensusRef = included.ref.collection('extractionRecords').doc('consensus');
    await consensusRef.delete();
    const reviewers = await included.ref.collection('extractionRecords').get();
    const reviewerRecord = reviewers.docs.find((record) => record.id !== 'consensus');
    if (reviewerRecord) {
      await reviewerRecord.ref.set({ status: 'DRAFT', submittedAt: FieldValue.delete(), updatedAt: now }, { merge: true });
    }
  }

  if (step === 3) {
    const assessed = papers.docs.find((paper) => paper.data().qualityResolution);
    if (!assessed) throw new Error('The rich demo source has no resolved assessment for Quality Assessment.');
    await assessed.ref.set({ qualityResolution: FieldValue.delete(), updatedAt: now }, { merge: true });
  }
}

async function seedStepFourFindings(projectRef: DocumentReference, marker: string) {
  const protocol = await projectRef.collection('protocol').doc('main').get();
  const questions = Array.isArray(protocol.data()?.researchQuestions)
    ? protocol.data()!.researchQuestions as Array<{ id?: unknown; code?: unknown }>
    : [];
  const answers = [
    'DEMO ONLY: The illustrative studies examine Codex and GitHub Copilot across code-generation and software-engineering tasks. This synthetic synthesis is provided for interface review only.',
    'DEMO ONLY: The illustrative evidence covers functional correctness and security weaknesses, with reported outcomes varying by task and evaluation setup.',
    'DEMO ONLY: The illustrative set includes a controlled productivity study; treat this summary as synthetic walkthrough content, not a review conclusion.',
  ];

  for (const [index, question] of questions.entries()) {
    if (typeof question.id !== 'string') continue;
    const findingRef = projectRef.collection('synthesisFindings').doc(question.id);
    if ((await findingRef.get()).exists) continue;
    const code = typeof question.code === 'string' ? question.code : `RQ${index + 1}`;
    await findingRef.set({
      projectId: projectRef.id,
      researchQuestionId: question.id,
      answerText: answers[index] ?? `DEMO ONLY: Synthetic response for ${code}, for UI walkthrough use only.`,
      status: index < 2 ? 'Finalized' : 'Draft',
      authorId: 'leader_user',
      createdAt: now,
      modifiedAt: now,
      demoWalkthrough: marker,
    });
  }
}
async function seedStep(step: (typeof steps)[number], sourceRef: DocumentReference) {
  const projectRef = db.collection('projects').doc(step.id);
  const marker = `${DEMO_KEY}-${step.number}`;
  const existing = await projectRef.get();
  if (existing.exists) {
    const existingKey = (existing.data()?.demoWalkthrough as { key?: string } | undefined)?.key;
    if (existingKey !== marker) {
      throw new Error(`Project ${step.id} already exists and is not owned by this seed; refusing to overwrite it.`);
    }
    const existingPapers = await papersForProject(projectRef).get();
    for (const paper of existingPapers.docs) await db.recursiveDelete(paper.ref);
    await db.recursiveDelete(projectRef);
  }

  const sourcePapers = await papersForProject(SOURCE_PROJECT_ID).get();
  const replacements = new Map<string, string>([
    [SOURCE_PROJECT_ID, step.id],
    [SOURCE_DEMO_KEY, marker],
    ...sourcePapers.docs.map((paper): [string, string] => [paper.id, `${step.id}_${paper.id}`]),
  ]);
  const sourceData = await sourceRef.get();
  const rewritten = rewriteValue(sourceData.data(), replacements) as Record<string, unknown>;
  const phases = statusesForStep(step.number);
  const title = `UI DEMO - Step ${step.number}: ${step.title}`;
  const reviewProcess = typeof rewritten.reviewProcess === 'object' && rewritten.reviewProcess
    ? rewritten.reviewProcess as Record<string, unknown>
    : {};

  const rootData = {
    ...rewritten,
    id: step.id,
    code: `PHASEB${step.number}`,
    name: title,
    title,
    description: `DEMO ONLY: Phase B step ${step.number} (${step.title}) for UI development. All study decisions and findings are illustrative.`,
    status: 1,
    statusText: 'Active',
    identification: phases.identification,
    studySelection: phases.studySelection,
    dataExtraction: phases.dataExtraction,
    qualityAssessment: phases.qualityAssessment,
    synthesis: phases.synthesis,
    reviewProcess: {
      ...reviewProcess,
      id: `rp_${step.id}`,
      processId: `rp_${step.id}`,
      reviewProcessId: `rp_${step.id}`,
      projectId: step.id,
      name: `${title} Process`,
      status: 1,
      statusText: 'InProgress',
      startedAt: now,
      completedAt: null,
      updatedAt: now,
    },
    demoWalkthrough: {
      key: marker,
      sourceProjectId: SOURCE_PROJECT_ID,
      step: step.number,
      phase: step.title,
      warning: 'DEMO ONLY: cloned illustrative records. Do not use as research results or manuscript evidence.',
      createdAt: now,
    },
    updatedAt: now,
  };

  await copyDocument(sourceRef, projectRef, replacements, rootData);
  for (const sourcePaper of sourcePapers.docs) {
    const targetPaperId = rewriteString(sourcePaper.id, replacements);
    await copyDocument(sourcePaper.ref, db.collection('papers').doc(targetPaperId), replacements);
  }
  await trimDataAfterStep(projectRef, step.number);
  await leaveOneItemInProgress(projectRef, step.number);
  if (step.number === 4) await seedStepFourFindings(projectRef, marker);
  console.log(`Seeded ${step.id} - Step ${step.number}: ${step.title}`);
}

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Refusing to seed: FIRESTORE_EMULATOR_HOST is required.');
  }

  const sourceRef = db.collection('projects').doc(SOURCE_PROJECT_ID);
  const source = await sourceRef.get();
  if (!source.exists) {
    throw new Error(`Source project ${SOURCE_PROJECT_ID} is missing. Run npm run seed:ui-demo first.`);
  }
  const sourceKey = (source.data()?.demoWalkthrough as { key?: string } | undefined)?.key;
  if (sourceKey !== SOURCE_DEMO_KEY) {
    throw new Error(`Source project ${SOURCE_PROJECT_ID} is not the rich UI demo; refusing to copy it.`);
  }

  for (const step of selectedSteps) await seedStep(step, sourceRef);
  console.log(requestedStep === undefined
    ? 'Created four emulator-only Phase B UI demo projects.'
    : `Created the emulator-only Phase B Step ${requestedStep} UI demo project.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
