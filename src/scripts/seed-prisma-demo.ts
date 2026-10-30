import { db } from '../config/firebase.js';
import { PrismaService } from '../modules/prisma/prisma.service.js';
import { buildStandardExtractionTemplate } from '../modules/data-extraction/extraction.templates.js';
import { extractionTemplateVersionRef } from '../modules/data-extraction/extraction.persistence.js';
import { buildSourceValueId } from '../modules/synthesis/synthesis-ids.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const PROJECT_ID = '7T9sjF0mapqW40EN1FHS';
const DEMO_KEY = 'prisma-2020-walkthrough-v1';
const COMPLETED = { status: 2, statusText: 'Completed' };
const REVIEWERS = ['reviewer_user', '1Ku9i80zt7eMEzlw7HBmOLbyCZk1'];
const OWNER = 'leader_user';
const now = new Date().toISOString();

const demoPapers = [
  { id: 'demo-prisma-duplicate', title: 'DEMO: Asynchronous Federated Optimization at the Edge', year: 2022, status: 'DUPLICATE', isDuplicate: true, stage: 'TITLE_ABSTRACT', reason: 'Duplicate record removed before screening.' },
  { id: 'demo-prisma-title-excluded', title: 'DEMO: Blockchain Knowledge Sharing for Connected Vehicles', year: 2021, status: 'EXCLUDED', isDuplicate: false, stage: 'TITLE_ABSTRACT', reason: 'Outside the review scope: no asynchronous federated learning evaluation.' },
  { id: 'demo-prisma-fulltext-excluded', title: 'DEMO: Synchronous Byzantine-Robust Aggregation', year: 2020, status: 'EXCLUDED', isDuplicate: false, stage: 'FULL_TEXT', reason: 'Full text did not evaluate asynchronous clients or edge availability.' },
  { id: 'demo-prisma-included-a', title: 'DEMO: Reputation-Driven Asynchronous Federated Learning', year: 2024, status: 'INCLUDED', isDuplicate: false, stage: 'FULL_TEXT', reason: '' },
  { id: 'demo-prisma-included-b', title: 'DEMO: Availability-Aware Aggregation for Heterogeneous Edge Systems', year: 2023, status: 'INCLUDED', isDuplicate: false, stage: 'FULL_TEXT', reason: '' },
] as const;

const existingPaperDecisions = [
  { id: '5jglWMO9RUYGTImNxUWa', title: 'Genuinely Distributed Byzantine Machine Learning', status: 'INCLUDED', stage: 'FULL_TEXT', reason: '' },
  { id: 'IuvnPc6ZAhoRWNaOAUbq', title: 'Secure and Efficient Blockchain-Based Knowledge Sharing for Intelligent Connected Vehicles', status: 'EXCLUDED', stage: 'FULL_TEXT', reason: 'DEMO decision: outside the review scope.' },
  { id: 'OTpdj02jGb2JatX3LSn8', title: 'MLlib: Machine Learning in Apache Spark', status: 'EXCLUDED', stage: 'TITLE_ABSTRACT', reason: 'DEMO decision: outside the review scope.' },
] as const;

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Refusing to seed: FIRESTORE_EMULATOR_HOST is required.');
  const projectRef = db.collection('projects').doc(PROJECT_ID);
  const projectSnapshot = await projectRef.get();
  if (!projectSnapshot.exists) throw new Error(`Project ${PROJECT_ID} was not found in the emulator.`);
  const project = projectSnapshot.data() ?? {};
  if (!String(project.name ?? project.title ?? '').includes('Robust, Secure and Availability-Aware')) {
    throw new Error('Project title did not match the expected dev review; refusing to write.');
  }

  const papers = [
    ...existingPaperDecisions.map((paper) => ({ ...paper, isDuplicate: false, year: null as number | null, synthetic: false })),
    ...demoPapers.map((paper) => ({ ...paper, synthetic: true })),
  ];
  const abstract = '[DEMO DATA ONLY] Synthetic walkthrough record for testing the review workflow. This text is not a source-paper abstract or research finding.';
  const qaStrategyId = `${PROJECT_ID}__strategy`;
  const qaChecklistId = `${qaStrategyId}__demo-checklist`;
  const qaCriteria = [
    { id: `${qaChecklistId}__method`, question: 'Is the study method described clearly?', weight: 1 },
    { id: `${qaChecklistId}__evidence`, question: 'Are the reported findings supported by evidence?', weight: 1 },
  ];
  await projectRef.collection('qualityTemplates').doc(qaStrategyId).set({
    id: qaStrategyId, projectId: PROJECT_ID, description: 'DEMO ONLY: sample quality appraisal criteria.',
    checklists: [{ id: qaChecklistId, name: 'DEMO appraisal', criteria: qaCriteria }],
    createdAt: now, updatedAt: now, createdBy: OWNER, demoWalkthrough: DEMO_KEY,
  }, { merge: true });

  for (const paper of papers) {
    const paperRef = papersForProject(projectRef).doc(paper.id);
    await paperRef.set({
      id: paper.id,
      projectId: PROJECT_ID,
      title: paper.title,
      normalizedTitle: paper.title.toLowerCase(),
      abstract: paper.synthetic ? abstract : '[DEMO DECISION ONLY] Existing source record retained; the sample screening outcome is simulated.',
      authors: paper.synthetic ? ['Demo Research Group'] : [],
      year: paper.year,
      source: paper.synthetic ? 'DEMO_SYNTHETIC' : 'EXISTING_RECORD_DEMO_DECISION',
      status: paper.status,
      isDuplicate: paper.isDuplicate,
      screeningStage: paper.stage,
      isConflict: false,
      demoWalkthrough: { key: DEMO_KEY, syntheticRecord: paper.synthetic, simulatedScreening: true },
      ...(paper.stage === 'FULL_TEXT' ? { pdf: { storagePath: `demo-only/${paper.id}.pdf`, fileName: `DEMO-${paper.id}.pdf`, sizeBytes: 1, uploadedAt: now, processingStatus: 'COMPLETED' } } : {}),
      createdAt: now,
      updatedAt: now,
    }, { merge: true });

    const assignment = projectRef.collection('reviewProcessPapers').doc(paper.id);
    await assignment.set({ id: paper.id, projectId: PROJECT_ID, paperId: paper.id, reviewProcessId: `rp_${PROJECT_ID}`, reviewerIds: REVIEWERS, memberIds: REVIEWERS, status: 'COMPLETED', assignedBy: OWNER, assignedAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY }, { merge: true });

    const stages = paper.status === 'DUPLICATE' ? ['TITLE_ABSTRACT']
      : paper.stage === 'FULL_TEXT' ? ['TITLE_ABSTRACT', 'FULL_TEXT'] : ['TITLE_ABSTRACT'];
    for (const stage of stages) {
      for (const reviewerId of REVIEWERS) {
        const decision = stage === 'FULL_TEXT'
          ? (paper.status === 'INCLUDED' ? 'INCLUDE' : 'EXCLUDE')
          : (paper.stage === 'TITLE_ABSTRACT' && paper.status === 'EXCLUDED' ? 'EXCLUDE' : 'INCLUDE');
        const decisionId = `${reviewerId}_${stage}`;
        await paperRef.collection('screeningDecisions').doc(decisionId).set({
          id: decisionId, projectId: PROJECT_ID, paperId: paper.id, reviewerId, stage, decision,
          ...(decision === 'EXCLUDE' ? { exclusionReasonId: stage === 'FULL_TEXT' ? 'demo-full-text-scope' : 'demo-title-abstract-scope', comment: paper.reason || 'DEMO ONLY: sample exclusion reason.' } : {}),
          createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY,
        }, { merge: true });
      }
    }

    if (paper.status === 'INCLUDED') await seedIncludedPaper(projectRef, paper.id, paper.title, paper.synthetic);
    if (paper.status === 'INCLUDED') {
      await paperRef.set({ qualityResolution: { id: `${PROJECT_ID}__${paper.id}`, qualityAssessmentProcessId: `qa_${PROJECT_ID}`, paperId: paper.id, finalDecision: 1, finalScore: 8, maxScore: 10, resolvedBy: OWNER, resolvedByName: 'Demo project owner', resolvedAt: now, method: 'DEMO', resolutionNotes: 'Synthetic walkthrough score; not an appraisal of the source paper.' }, updatedAt: now }, { merge: true });
      for (const reviewerId of REVIEWERS) {
        await projectRef.collection('qualityAssignments').doc(`${paper.id}__${reviewerId}`).set({ id: `${paper.id}__${reviewerId}`, projectId: PROJECT_ID, paperId: paper.id, userId: reviewerId, assignedBy: OWNER, assignedAt: now, demoWalkthrough: DEMO_KEY });
        await paperRef.collection('qualityAssessments').doc(reviewerId).set({ id: reviewerId, projectId: PROJECT_ID, paperId: paper.id, reviewerId, reviewerName: 'Demo reviewer', scores: Object.fromEntries(qaCriteria.map((criterion) => [criterion.id, { score: 4, comment: 'DEMO ONLY: synthetic score.' }])), totalScore: 8, maxScore: 10, notes: 'DEMO ONLY: synthetic assessment.', createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY });
      }
    }
  }

  await seedSynthesis(projectRef);
  await projectRef.set({
    demoWalkthrough: { key: DEMO_KEY, warning: 'All screening decisions, quality scores, and synthesis values in this walkthrough are simulated. Do not use as research results.', createdAt: now },
    statusText: 'Active',
    identification: { ...COMPLETED, startedAt: now, completedAt: now, updatedAt: now },
    studySelection: { ...COMPLETED, startedAt: now, completedAt: now, updatedAt: now },
    qualityAssessment: { ...COMPLETED, startedAt: now, completedAt: now, updatedAt: now },
    dataExtraction: { ...COMPLETED, startedAt: now, completedAt: now, updatedAt: now },
    synthesis: { ...COMPLETED, startedAt: now, completedAt: now, updatedAt: now },
  }, { merge: true });

  const report = await new PrismaService().generateReport(PROJECT_ID, OWNER, { notes: 'DEMO ONLY: simulated PRISMA 2020 flow walkthrough.' });
  console.log(JSON.stringify({ projectId: PROJECT_ID, demoKey: DEMO_KEY, warning: 'All seeded decisions/results are simulated.', statistics: report.statistics, reportId: report.id }, null, 2));
}

async function seedIncludedPaper(projectRef: FirebaseFirestore.DocumentReference, paperId: string, title: string, synthetic: boolean) {
  const template = buildStandardExtractionTemplate(PROJECT_ID, now);
  const templateRef = projectRef.collection('extractionTemplates').doc(template.templateId);
  await templateRef.set(template, { merge: true });
  await extractionTemplateVersionRef(templateRef, template.version).set(template, { merge: true });
  const fields = template.sections.flatMap((section) => section.fields);
  const values = Object.fromEntries(fields.map((field) => {
    const value = field.name.includes('title') || field.name.includes('TiÃªu') ? title
      : field.fieldType === 1 ? 2024
        : `[DEMO ONLY] Synthetic extraction value for ${field.name}.`;
    return [field.fieldId, field.fieldType === 1 ? { numericValue: value } : { stringValue: value }];
  }));
  const base = { projectId: PROJECT_ID, paperId, templateId: template.templateId, templateVersion: template.version, citation: { title, authors: ['Demo Research Group'], year: 2024 }, version: 1, createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY };
  await projectRef.collection('extractionAssignments').doc(paperId).set({ ...base, reviewerIds: REVIEWERS, assignedBy: OWNER, assignedAt: now });
  const paperRef = papersForProject(projectRef).doc(paperId);
  for (const reviewerId of REVIEWERS) await paperRef.collection('extractionRecords').doc(reviewerId).set({ ...base, id: reviewerId, reviewerId, draftValues: values, values, status: 'SUBMITTED', submittedAt: now });
  await paperRef.collection('extractionRecords').doc('consensus').set({ ...base, id: 'consensus', reviewerIds: REVIEWERS, values, findings: [], status: 'COMPLETED', completedAt: now });
}

async function seedSynthesis(projectRef: FirebaseFirestore.DocumentReference) {
  const included = [...existingPaperDecisions, ...demoPapers].filter((paper) => paper.status === 'INCLUDED');
  const template = buildStandardExtractionTemplate(PROJECT_ID, now);
  const summaryField = template.sections[1]?.fields[0];
  if (!summaryField) throw new Error('Standard extraction template has no findings field.');
  if (!summaryField.fieldId) throw new Error('Standard extraction summary field has no id.');
  const first = included[0];
  const themeId = `demo-theme-${DEMO_KEY}`;
  const themeRef = projectRef.collection('synthesisThemes').doc(themeId);
  await themeRef.set({ projectId: PROJECT_ID, name: 'DEMO: Asynchronous edge resilience', description: 'Synthetic theme for the walkthrough only.', colorCode: '#1677c8', researchQuestionId: null, createdById: OWNER, createdAt: now, modifiedAt: now, demoWalkthrough: DEMO_KEY });
  const sourceId = buildSourceValueId(first.id, summaryField.fieldId);
  await themeRef.collection('evidence').doc(`demo-${first.id}`).set({ extractedDataValueId: sourceId, notes: 'Synthetic evidence citation.', source: { extractedDataValueId: sourceId, paperId: first.id, paperTitle: first.title, fieldId: summaryField.fieldId, fieldName: summaryField.name, stringValue: '[DEMO ONLY] Synthetic finding about asynchronous aggregation.', numericValue: null, booleanValue: null, optionId: null, displayValue: '[DEMO ONLY] Synthetic finding about asynchronous aggregation.', qaScore: 4, isHighQuality: true }, createdById: OWNER, createdAt: now, modifiedAt: now, demoWalkthrough: DEMO_KEY });
  await projectRef.collection('synthesisStrategies').doc(`demo-${DEMO_KEY}`).set({ synthesisStrategyId: `demo-${DEMO_KEY}`, synthesisProcessId: `sy_${PROJECT_ID}`, synthesisType: 'NarrativeThematic', description: 'DEMO ONLY: narrative synthesis of synthetic walkthrough records.', targetResearchQuestionIds: [], dataGroupingPlan: 'Group by security, aggregation, and availability.', sensitivityAnalysisPlan: null, createdAt: now, updatedAt: now, demoWalkthrough: DEMO_KEY });
  const protocol = await projectRef.collection('protocol').doc('main').get();
  const questions = Array.isArray(protocol.data()?.researchQuestions) ? protocol.data()!.researchQuestions as Array<{ id: string }> : [];
  for (const question of questions) await projectRef.collection('synthesisFindings').doc(question.id).set({ projectId: PROJECT_ID, researchQuestionId: question.id, answerText: '[DEMO ONLY] Synthetic walkthrough answer. Replace with evidence-based findings after a real review.', status: 'Finalized', authorId: OWNER, createdAt: now, modifiedAt: now, demoWalkthrough: DEMO_KEY });
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
