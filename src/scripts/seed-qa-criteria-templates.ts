import { db } from '../config/firebase.js';

/**
 * Dev helper: puts the system templates of quality assessment criteria into Firestore. The questions
 * live here as data, not in the application: administrators can edit or delete them afterwards
 * through `/api/quality-assessment/criteria-templates`.
 *
 * Usage: npx tsx src/scripts/seed-qa-criteria-templates.ts
 * Safe to run more than once (fixed document ids, existing templates are overwritten).
 */
const LEGACY_DEFAULT_QUESTIONS = [
  'Is the paper based on research (or is it a discussion paper based on expert opinion)?',
  'What research method was used: Experiment, Quasi-Experiment, Lessons learnt, Case study, Opinion Survey, Tertiary Study, Other (specify)?',
  'Is there a clear statement of the aims of the study?',
  'Is there an adequate description of the context in which the research or observation was carried out?',
  'Was the research method appropriate to address the aims of the research? (i.e. Expert Opinion).',
  'Was the recruitment strategy (for human-based experiments and quasi-experiments) or experimental material or context (for lessons learnt) appropriate to the aims of the research?',
  'For empirical studies (apart from Lessons Learnt), was there a control group or baseline with which to evaluate SR procedures/techniques?',
  'For empirical studies (apart from Lessons Learnt), was the data collected in a way that addressed the research issue?',
  'For empirical studies (apart from Lessons Learnt), was the data analysis sufficiently rigorous?',
  'Has the relationship between researcher and participants been considered to an adequate degree?',
  'Is there a clear statement of findings?',
  'Is the study of value for research or practice?',
];

const templates = [
  {
    id: 'system_qa_default_12',
    name: 'Default checklist',
    description:
      'The question set that used to be built into the frontend. Several questions only apply to empirical studies, '
      + 'and the first two are classification questions. Review it before relying on it.',
    source: null, // nobody documented where these questions come from; add a citation once it is verified
    criteria: LEGACY_DEFAULT_QUESTIONS.map((question) => ({ question, weight: 1 })),
  },
];

const main = async () => {
  const now = new Date().toISOString();
  for (const template of templates) {
    await db.collection('qualityCriteriaTemplates').doc(template.id).set({
      ...template,
      scope: 'SYSTEM',
      ownerId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  console.log(JSON.stringify({ seeded: templates.map(({ id, name, criteria }) => ({ id, name, questions: criteria.length })) }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
