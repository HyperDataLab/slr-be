import { picocWizardDataSchema, type PicocWizardData } from './picoc-wizard.schemas.js';

type LegacyRecord = Record<string, unknown>;

export interface LegacyWizardSources {
  aiSetupDetails?: LegacyRecord | null;
  protocolMain?: LegacyRecord | null;
  project?: LegacyRecord | null;
}

const recordOf = (value: unknown): LegacyRecord | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as LegacyRecord
    : undefined;

/**
 * Converts an existing PICOC value without guessing how a scalar string should be tokenized.
 * The current AI setup stores one scalar string per component; the protocol stores arrays.
 */
const termsFromLegacy = (value: unknown, fieldName: string): string[] => {
  // Legacy null, omitted, and empty scalar fields all display as an empty form value.
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((term) => typeof term === 'string')) return [...value];
  throw new TypeError(`Legacy PICOC field ${fieldName} must be a string or an array of strings`);
};

const protocolPicocToCanonical = (value: unknown): PicocWizardData['picoc'] => {
  const protocolPicoc = recordOf(value) ?? {};
  return {
    population: termsFromLegacy(protocolPicoc.population, 'population'),
    intervention: termsFromLegacy(protocolPicoc.intervention, 'intervention'),
    comparator: termsFromLegacy(protocolPicoc.comparison, 'comparison'),
    outcome: termsFromLegacy(protocolPicoc.outcome, 'outcome'),
    context: termsFromLegacy(protocolPicoc.context, 'context'),
  };
};

const savedPicocToCanonical = (value: unknown): PicocWizardData['picoc'] => {
  const savedPicoc = recordOf(value) ?? {};
  return {
    population: termsFromLegacy(savedPicoc.population, 'population'),
    intervention: termsFromLegacy(savedPicoc.intervention, 'intervention'),
    comparator: termsFromLegacy(savedPicoc.comparator, 'comparator'),
    outcome: termsFromLegacy(savedPicoc.outcome, 'outcome'),
    context: termsFromLegacy(savedPicoc.context, 'context'),
  };
};

const mapResearchQuestions = (value: unknown): PicocWizardData['researchQuestions'] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TypeError('Legacy researchQuestions must be an array');

  return value.map((item, index) => {
    const question = recordOf(item) ?? {};
    return {
      id: question.id || question.code || `rq_${index + 1}`,
      questionText: question.questionText || question.question || '',
    } as PicocWizardData['researchQuestions'][number];
  });
};

/**
 * Maps the exact legacy read precedence used by AISetupService.getSetupDetails:
 * saved setup fields first; project defaults for topic/objective/domain; protocol fallback for PICOC
 * and research questions. A present saved PICOC object or research-question array is authoritative,
 * including when it is empty.
 */
export const mapLegacyWizardSources = ({
  aiSetupDetails,
  protocolMain,
  project,
}: LegacyWizardSources): PicocWizardData => {
  const saved = aiSetupDetails ?? undefined;
  const protocol = protocolMain ?? undefined;
  const projectData = project ?? undefined;

  const picoc = saved?.picoc !== undefined && saved.picoc !== null
    ? savedPicocToCanonical(saved.picoc)
    : protocolPicocToCanonical(recordOf(protocol?.pico));

  const questionsSource = saved?.researchQuestions ?? protocol?.researchQuestions;
  const questions = mapResearchQuestions(questionsSource).map((question, index) => ({
    ...question,
    // Match the legacy API's final empty-string fallback while requiring non-empty questions in
    // the canonical contract only when an actual question record is present.
    questionText: question.questionText || '',
    id: question.id || `rq_${index + 1}`,
  }));

  return picocWizardDataSchema.parse({
    schemaVersion: 1,
    researchTopic: saved?.researchTopic ?? projectData?.title ?? projectData?.name ?? '',
    researchObjective: saved?.researchObjective ?? projectData?.description ?? '',
    domain: saved?.domain ?? projectData?.domain ?? '',
    language: saved?.language ?? 'English',
    picoc,
    researchQuestions: questions,
  });
};

/** Legacy projections for use by a later compatibility service; timestamps remain writer-owned. */
export const mapWizardToLegacySetupDetails = (
  wizard: PicocWizardData,
  existingDetails: LegacyRecord,
) => ({
  ...existingDetails,
  researchTopic: wizard.researchTopic,
  researchObjective: wizard.researchObjective,
  domain: wizard.domain,
  language: wizard.language,
  picoc: {
    population: wizard.picoc.population.join(', '),
    intervention: wizard.picoc.intervention.join(', '),
    comparator: wizard.picoc.comparator.join(', '),
    outcome: wizard.picoc.outcome.join(', '),
    context: wizard.picoc.context.join(', '),
  },
  researchQuestions: wizard.researchQuestions.map(({ id, questionText }) => ({ id, questionText })),
});

export const mapWizardToLegacyProtocol = (
  wizard: PicocWizardData,
  existingProtocol: LegacyRecord,
) => {
  const existingPicoc = recordOf(existingProtocol.pico) ?? {};
  const existingQuestions = Array.isArray(existingProtocol.researchQuestions)
    ? existingProtocol.researchQuestions
        .map((question) => recordOf(question))
        .filter((question): question is LegacyRecord => question !== undefined)
    : [];
  const existingQuestionsById = new Map(
    existingQuestions
      .map((question) => [question.id || question.code, question] as const)
      .filter(([id]) => typeof id === 'string' && id.length > 0),
  );

  return {
    ...existingProtocol,
    pico: {
      ...existingPicoc,
      population: [...wizard.picoc.population],
      intervention: [...wizard.picoc.intervention],
      comparison: [...wizard.picoc.comparator],
      outcome: [...wizard.picoc.outcome],
      context: [...wizard.picoc.context],
    },
    researchQuestions: wizard.researchQuestions.map(({ id, questionText }, index) => {
      const questionId = id || `rq_${index + 1}`;
      const existingQuestion = existingQuestionsById.get(questionId);
      return {
        ...existingQuestion,
        id: questionId,
        code: `RQ${index + 1}`,
        question: questionText,
        rationale: existingQuestion?.rationale ?? '',
      };
    }),
  };
};
