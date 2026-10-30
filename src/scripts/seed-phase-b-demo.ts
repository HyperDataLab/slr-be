import { db } from '../config/firebase.js';
import { PrismaService } from '../modules/prisma/prisma.service.js';
import { buildStandardExtractionTemplate } from '../modules/data-extraction/extraction.templates.js';
import { extractionTemplateVersionRef } from '../modules/data-extraction/extraction.persistence.js';
import { buildSourceValueId } from '../modules/synthesis/synthesis-ids.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const PROJECT_ID = '7p9RXz1PSkhXQHOEaIYf';
const EXPECTED_TITLE = 'Robust, Secure and Availability-Aware Asynchronous Federated Learning for Heterogeneous Edge Systems: Protocol for a Systematic Review (retrospective registration)';
const DEMO_KEY = 'phase-b-demo-v1';
const OWNER_ID = 'leader_user';
const REVIEWERS = [
  { id: 'reviewer_test_1', email: 'reviewer1@slr.local', name: 'Test Reviewer 1' },
  { id: 'reviewer_test_2', email: 'reviewer2@slr.local', name: 'Test Reviewer 2' },
] as const;
const COMPLETED = { status: 2, statusText: 'Completed' } as const;
const now = new Date().toISOString();

const syntheticStudies = [
  { id: 'demo-afl-study-1', title: 'DEMO: Availability-Aware Asynchronous Federated Learning at the Edge', year: 2024 },
  { id: 'demo-afl-study-2', title: 'DEMO: Robust Aggregation under Stale Updates in Heterogeneous Federated Systems', year: 2023 },
  { id: 'demo-afl-study-3', title: 'DEMO: Secure Client Selection for Intermittent Edge Federated Learning', year: 2022 },
] as const;

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Refusing to seed: FIRESTORE_EMULATOR_HOST is required.');
  }

  const projectRef = db.collection('projects').doc(PROJECT_ID);
  const projectSnapshot = await projectRef.get();
  if (!projectSnapshot.exists) throw new Error(`Project ${PROJECT_ID} was not found in the emulator.`);
  const project = projectSnapshot.data() ?? {};
  if (String(project.title ?? project.name ?? '') !== EXPECTED_TITLE) {
    throw new Error('Project title did not match the expected project; refusing to write.');
  }
  if (project.demoWalkthrough && (project.demoWalkthrough as { key?: string }).key !== DEMO_KEY) {
    throw new Error('Project already has a different demo seed; refusing to overwrite it.');
  }

  const papersSnapshot = await papersForProject(projectRef).get();
  const importedPapers = papersSnapshot.docs.filter((doc) => doc.data().status === 'IMPORTED');
  const alreadySeededPapers = papersSnapshot.docs.filter((doc) => doc.data().demoWalkthrough?.key === DEMO_KEY);
  if (papersSnapshot.size !== 10 && !(papersSnapshot.size === 13 && alreadySeededPapers.length === 13)) {
    throw new Error(`Expected exactly 10 existing RIS records (or 13 records from this seed), found ${papersSnapshot.size}.`);
  }
  if (papersSnapshot.size === 10 && importedPapers.length !== 10) {
    throw new Error('Existing paper statuses changed since inspection; refusing to seed over screening work.');
  }
  if (papersSnapshot.size === 13 && alreadySeededPapers.length !== 13) {
    throw new Error('Existing project records do not match this demo seed; refusing to overwrite.');
  }

  const existingReasons = await projectRef.collection('studySelectionExclusionReasons').get();
  if (!existingReasons.empty && !existingReasons.docs.every((doc) => doc.data().demoWalkthrough === DEMO_KEY)) {
    throw new Error('Project already has non-demo exclusion reasons; refusing to overwrite review configuration.');
  }

  await seedReviewers(projectRef);
  await projectRef.collection('studySelectionExclusionReasons').doc('demo-out-of-scope').set({
    id: 'demo-out-of-scope', projectId: PROJECT_ID,
    name: 'Outside the protocol scope',
    description: 'DEMO ONLY: the record does not concern asynchronous federated learning in edge systems.',
    createdAt: now, updatedAt: now, createdBy: OWNER_ID, demoWalkthrough: DEMO_KEY,
  }, { merge: true });

  const qualityTemplateId = `${PROJECT_ID}__strategy`;
  const checklistId = `${qualityTemplateId}__demo-checklist`;
  const criteria = [
    { id: `${checklistId}__method`, question: 'Is the evaluation method described?', weight: 1 },
    { id: `${checklistId}__evidence`, question: 'Are the reported results supported by evidence?', weight: 1 },
  ];
  await projectRef.collection('qualityTemplates').doc(qualityTemplateId).set({
    id: qualityTemplateId, projectId: PROJECT_ID,
    description: 'DEMO ONLY: sample quality appraisal criteria.',
    checklists: [{ id: checklistId, name: 'DEMO appraisal', criteria }],
    createdAt: now, updatedAt: now, createdBy: OWNER_ID, demoWalkthrough: DEMO_KEY,
  }, { merge: true });

  for (const doc of importedPapers) {
    const paperRef = doc.ref;
    const paper = doc.data();
    const reason = 'DEMO ONLY: title and imported metadata are outside the protocol scope; abstract/full text were not available for this simulated decision.';
    await paperRef.set({
      status: 'EXCLUDED', screeningStage: 'TITLE_ABSTRACT', isConflict: false,
      exclusionReasonId: 'demo-out-of-scope',
      demoWalkthrough: { key: DEMO_KEY, simulatedScreening: true }, updatedAt: now,
    }, { merge: true });
    await seedAssignment(projectRef, paper.id, paper.title);
    for (const reviewer of REVIEWERS) {
      const decisionId = `${reviewer.id}_TITLE_ABSTRACT`;
      await paperRef.collection('screeningDecisions').doc(decisionId).set({
        id: decisionId, projectId: PROJECT_ID, paperId: paper.id, reviewerId: reviewer.id,
        stage: 'TITLE_ABSTRACT', decision: 'EXCLUDE', exclusionReasonId: 'demo-out-of-scope',
        comment: reason, createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
      }, { merge: true });
    }
  }

  const template = buildStandardExtractionTemplate(PROJECT_ID, now);
  const templateRef = projectRef.collection('extractionTemplates').doc(template.templateId);
  await templateRef.set(template, { merge: true });
  await extractionTemplateVersionRef(templateRef, template.version).set(template, { merge: true });
  const extractionFields = template.sections.flatMap((section) => section.fields);
  const summaryField = template.sections[1]?.fields[0];
  if (!summaryField?.fieldId) throw new Error('Standard extraction template is missing its summary field.');

  const includedTitles: string[] = [];
  for (const study of syntheticStudies) {
    includedTitles.push(study.title);
    const paperRef = papersForProject(projectRef).doc(study.id);
    await paperRef.set({
      id: study.id, projectId: PROJECT_ID, title: study.title,
      normalizedTitle: study.title.toLowerCase(),
      abstract: '[DEMO DATA ONLY] Synthetic walkthrough record. This is not a source-paper abstract or research finding.',
      authors: ['Demo Research Group'], year: study.year, journal: null, doi: null,
      source: 'DEMO_SYNTHETIC', status: 'INCLUDED', isDuplicate: false,
      screeningStage: 'FULL_TEXT', isConflict: false,
      exclusionReasonId: null,
      demoWalkthrough: { key: DEMO_KEY, syntheticRecord: true, simulatedScreening: true },
      createdAt: now, updatedAt: now,
    }, { merge: true });
    await seedAssignment(projectRef, study.id, study.title);

    for (const stage of ['TITLE_ABSTRACT', 'FULL_TEXT'] as const) {
      for (const reviewer of REVIEWERS) {
        const decisionId = `${reviewer.id}_${stage}`;
        await paperRef.collection('screeningDecisions').doc(decisionId).set({
          id: decisionId, projectId: PROJECT_ID, paperId: study.id, reviewerId: reviewer.id,
          stage, decision: 'INCLUDE', createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
        }, { merge: true });
      }
    }

    await paperRef.set({
      qualityResolution: {
        id: `${PROJECT_ID}__${study.id}`, qualityAssessmentProcessId: `qa_${PROJECT_ID}`,
        paperId: study.id, finalDecision: 1, finalScore: 8, maxScore: 10,
        resolvedBy: OWNER_ID, resolvedByName: 'Demo project owner', resolvedAt: now,
        method: 'DEMO', resolutionNotes: 'Synthetic score; no source paper was appraised.',
      }, updatedAt: now,
    }, { merge: true });
    for (const reviewer of REVIEWERS) {
      await projectRef.collection('qualityAssignments').doc(`${study.id}__${reviewer.id}`).set({
        id: `${study.id}__${reviewer.id}`, projectId: PROJECT_ID, paperId: study.id,
        userId: reviewer.id, assignedBy: OWNER_ID, assignedAt: now, demoWalkthrough: DEMO_KEY,
      }, { merge: true });
      await paperRef.collection('qualityAssessments').doc(reviewer.id).set({
        id: reviewer.id, projectId: PROJECT_ID, paperId: study.id, reviewerId: reviewer.id,
        reviewerName: reviewer.name,
        scores: Object.fromEntries(criteria.map((criterion) => [criterion.id, { score: 4, comment: 'DEMO ONLY: synthetic score.' }])),
        totalScore: 8, maxScore: 10, notes: 'DEMO ONLY: synthetic assessment.',
        createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
      }, { merge: true });
    }

    const values = Object.fromEntries(extractionFields.map((field) => [
      field.fieldId,
      field.fieldType === 1
        ? { numericValue: study.year }
        : { stringValue: field.fieldId === summaryField.fieldId
          ? '[DEMO ONLY] Synthetic finding for workflow display; replace with extracted source evidence.'
          : `[DEMO ONLY] Synthetic extraction value for ${field.name}.` },
    ]));
    const citation = { title: study.title, authors: ['Demo Research Group'], year: study.year };
    const base = {
      projectId: PROJECT_ID, paperId: study.id, templateId: template.templateId,
      templateVersion: template.version, citation, version: 1, createdAt: now,
      updatedAt: now, demoWalkthrough: DEMO_KEY,
    };
    await projectRef.collection('extractionAssignments').doc(study.id).set({
      ...base, reviewerIds: REVIEWERS.map(({ id }) => id), assignedBy: OWNER_ID, assignedAt: now,
    }, { merge: true });
    for (const reviewer of REVIEWERS) {
      await paperRef.collection('extractionRecords').doc(reviewer.id).set({
        ...base, id: reviewer.id, reviewerId: reviewer.id,
        draftValues: values, values, status: 'SUBMITTED', submittedAt: now,
      }, { merge: true });
    }
    await paperRef.collection('extractionRecords').doc('consensus').set({
      ...base, id: 'consensus', reviewerIds: REVIEWERS.map(({ id }) => id),
      values, findings: [], status: 'COMPLETED', completedAt: now,
    }, { merge: true });
  }

  await seedDemoSynthesis(projectRef, summaryField.fieldId, syntheticStudies[0].id, syntheticStudies[0].title);

  const completedAt = new Date().toISOString();
  await projectRef.set({
    demoWalkthrough: {
      key: DEMO_KEY,
      warning: 'All screening decisions, QA scores, extraction values and synthesis findings are simulated. Do not use as research results or manuscript evidence.',
      createdAt: now,
    },
    identification: { ...COMPLETED, startedAt: now, completedAt, updatedAt: completedAt },
    studySelection: { ...COMPLETED, startedAt: now, completedAt, updatedAt: completedAt },
    qualityAssessment: { ...COMPLETED, startedAt: now, completedAt, updatedAt: completedAt },
    dataExtraction: { ...COMPLETED, startedAt: now, completedAt, updatedAt: completedAt },
    synthesis: { ...COMPLETED, startedAt: now, completedAt, updatedAt: completedAt },
    reviewProcess: {
      id: `rp_${PROJECT_ID}`, projectId: PROJECT_ID, status: 2, statusText: 'Completed',
      completedAt, updatedAt: completedAt,
    },
    updatedAt: completedAt,
  }, { merge: true });

  const report = await new PrismaService().generateReport(PROJECT_ID, OWNER_ID, {
    notes: 'DEMO ONLY: simulated PRISMA 2020 flow for UI/workflow walkthrough.',
  });
  console.log(JSON.stringify({
    projectId: PROJECT_ID, demoKey: DEMO_KEY, warning: 'All seeded decisions and results are simulated.',
    existingRecordsExcluded: importedPapers.length, syntheticStudiesIncluded: includedTitles,
    reportId: report.id, statistics: report.statistics,
  }, null, 2));
}

async function seedReviewers(projectRef: FirebaseFirestore.DocumentReference) {
  const project = (await projectRef.get()).data() ?? {};
  const existingIds = Array.isArray(project.memberUserIds) ? project.memberUserIds as string[] : [];
  for (const reviewer of REVIEWERS) {
    await db.collection('users').doc(reviewer.id).set({
      uid: reviewer.id, email: reviewer.email, displayName: reviewer.name,
      username: reviewer.email.split('@')[0], globalRole: 'USER', updatedAt: now,
    }, { merge: true });
    await projectRef.collection('members').doc(reviewer.id).set({
      userId: reviewer.id, role: 'REVIEWER', email: reviewer.email,
      fullName: reviewer.name, joinedAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
    }, { merge: true });
  }
  await projectRef.set({
    memberUserIds: [...new Set([...existingIds, ...REVIEWERS.map(({ id }) => id)])],
  }, { merge: true });
}

async function seedAssignment(projectRef: FirebaseFirestore.DocumentReference, paperId: string, title: string) {
  await projectRef.collection('reviewProcessPapers').doc(paperId).set({
    id: paperId, projectId: PROJECT_ID, paperId, reviewProcessId: `rp_${PROJECT_ID}`,
    title, reviewerIds: REVIEWERS.map(({ id }) => id), memberIds: REVIEWERS.map(({ id }) => id),
    status: 'COMPLETED', assignedBy: OWNER_ID, assignedAt: now, updatedAt: now,
    demoWalkthrough: DEMO_KEY,
  }, { merge: true });
}

async function seedDemoSynthesis(
  projectRef: FirebaseFirestore.DocumentReference,
  fieldId: string,
  paperId: string,
  paperTitle: string,
) {
  const themeId = `demo-theme-${DEMO_KEY}`;
  const themeRef = projectRef.collection('synthesisThemes').doc(themeId);
  for (const oldId of [`${PROJECT_ID}__${themeId}`, `${PROJECT_ID}__${PROJECT_ID}__${themeId}`]) {
    const oldThemeRef = projectRef.collection('synthesisThemes').doc(oldId);
    if ((await oldThemeRef.get()).exists && oldThemeRef.id.includes(DEMO_KEY)) await db.recursiveDelete(oldThemeRef);
  }
  await themeRef.set({
    projectId: PROJECT_ID, name: 'DEMO: Edge availability and asynchronous aggregation',
    description: 'Synthetic theme for workflow display only.', colorCode: '#1677c8',
    researchQuestionId: null, createdById: OWNER_ID, createdAt: now, modifiedAt: now,
    demoWalkthrough: DEMO_KEY,
  }, { merge: true });
  const sourceId = buildSourceValueId(paperId, fieldId);
  const evidenceId = `demo-evidence-${paperId}`;
  await themeRef.collection('evidence').doc(evidenceId).set({
    extractedDataValueId: sourceId,
    notes: 'DEMO ONLY: synthetic evidence citation.',
    source: {
      extractedDataValueId: sourceId, paperId, paperTitle, fieldId,
      fieldName: 'DEMO summary', stringValue: '[DEMO ONLY] Synthetic finding.',
      numericValue: null, booleanValue: null, optionId: null,
      displayValue: '[DEMO ONLY] Synthetic finding.', qaScore: 4, isHighQuality: true,
    },
    createdById: OWNER_ID, createdAt: now, modifiedAt: now, demoWalkthrough: DEMO_KEY,
  }, { merge: true });
  await projectRef.collection('synthesisStrategies').doc(`demo-${DEMO_KEY}`).set({
    synthesisStrategyId: `demo-${DEMO_KEY}`, synthesisProcessId: `sy_${PROJECT_ID}`,
    synthesisType: 'NarrativeThematic', description: 'DEMO ONLY: synthetic walkthrough strategy.',
    targetResearchQuestionIds: [], dataGroupingPlan: 'Synthetic grouping for workflow display.',
    sensitivityAnalysisPlan: null, createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
  }, { merge: true });
  const protocol = await projectRef.collection('protocol').doc('main').get();
  const questions = Array.isArray(protocol.data()?.researchQuestions)
    ? protocol.data()!.researchQuestions as Array<{ id?: string }>
    : [];
  for (const question of questions) {
    if (!question.id) continue;
    const oldFindingRef = projectRef.collection('synthesisFindings').doc(`${PROJECT_ID}__${question.id}`);
    const oldFindingSnapshot = await oldFindingRef.get();
    if (oldFindingSnapshot.exists && oldFindingSnapshot.data()?.demoWalkthrough === DEMO_KEY) await oldFindingRef.delete();
    await projectRef.collection('synthesisFindings').doc(question.id).set({
      projectId: PROJECT_ID, researchQuestionId: question.id,
      answerText: '[DEMO ONLY] Synthetic walkthrough answer. Replace with evidence-based findings after a real review.',
      status: 'Finalized', authorId: OWNER_ID, createdAt: now, modifiedAt: now,
      demoWalkthrough: DEMO_KEY,
    }, { merge: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
