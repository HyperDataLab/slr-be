import { z } from 'zod';

/** Firestore documents have a 1 MiB limit. Keep a margin for document metadata/index overhead. */
export const PICOC_WIZARD_MAX_SERIALIZED_BYTES = 900 * 1024;

const MAX_PICOC_TERMS_PER_COMPONENT = 50;
const MAX_PICOC_TERM_LENGTH = 500;
const MAX_RESEARCH_QUESTIONS = 100;
const MAX_RESEARCH_QUESTION_LENGTH = 1000;

// Omitted fields and null are invalid in canonical data. Empty strings are preserved for the
// existing scalar setup fields. An empty PICOC terms array or researchQuestions array explicitly
// clears that collection of values; a term itself may not be null.
const setupText = (maximum: number) => z.string().max(maximum);

export const picocTermsSchema = z.array(z.string().max(MAX_PICOC_TERM_LENGTH)).max(MAX_PICOC_TERMS_PER_COMPONENT);

export const picocWizardResearchQuestionSchema = z.object({
  id: z.string().min(1).max(128),
  // Empty legacy question text is readable in the existing setup API; the FE omits it on save.
  questionText: z.string().max(MAX_RESEARCH_QUESTION_LENGTH),
}).strict();

export const picocWizardDataSchema = z.object({
  schemaVersion: z.literal(1),
  researchTopic: setupText(200),
  researchObjective: setupText(2000),
  domain: setupText(500),
  language: setupText(100),
  picoc: z.object({
    population: picocTermsSchema,
    intervention: picocTermsSchema,
    comparator: picocTermsSchema,
    outcome: picocTermsSchema,
    context: picocTermsSchema,
  }).strict(),
  researchQuestions: z.array(picocWizardResearchQuestionSchema).max(MAX_RESEARCH_QUESTIONS),
}).strict().superRefine((value, context) => {
  const serializedBytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (serializedBytes > PICOC_WIZARD_MAX_SERIALIZED_BYTES) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Serialized PICOC Wizard document must not exceed ${PICOC_WIZARD_MAX_SERIALIZED_BYTES} bytes`,
      path: [],
    });
  }
});

export type PicocWizardData = z.infer<typeof picocWizardDataSchema>;
