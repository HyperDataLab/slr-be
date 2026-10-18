import { z } from 'zod';
import { CITATION_PATTERN, COMPONENT_GUIDE, describeAiFailure, normalizeTerm } from './picoc-suggestion.service.js';
import type { LlmJsonClient } from './picoc-llm.client.js';
import {
  PICOC_COMPONENTS,
  type PicocComponent,
  type PicocWizardDraft,
  type QualityGateResult,
} from './picoc-wizard-state.schemas.js';

export const PICOC_SEMANTIC_GATE_PROMPT_VERSION = 'picoc-semantic-v1';

/** Stored result of the on-demand AI check, valid only for the revision it evaluated. */
export interface SemanticGateRecord {
  revision: number;
  evaluatedAt: string;
  model: string | null;
  promptVersion: string;
  results: QualityGateResult[];
}

const COMPONENT_LABELS: Record<PicocComponent, string> = {
  population: 'Population',
  intervention: 'Intervention',
  comparison: 'Comparison',
  outcome: 'Outcome',
  context: 'Context',
};

const llmResponseSchema = z.object({
  misplaced: z.array(z.unknown()).max(30).default([]),
  outcomeAlignment: z.object({
    aligned: z.boolean(),
    reason: z.string().trim().min(1).max(400),
    missing: z.array(z.string().trim().min(1).max(120)).max(5).default([]),
  }).optional(),
});

const misplacedSchema = z.object({
  label: z.string().trim().min(1).max(300),
  component: z.enum(PICOC_COMPONENTS),
  suggestedComponent: z.enum(PICOC_COMPONENTS),
  reason: z.string().trim().min(1).max(300),
});

const selected = (draft: PicocWizardDraft, component: PicocComponent) =>
  draft.picoc[component].filter((item) => item.status === 'selected').map((item) => item.label);

const notRun = (gateId: 'G3' | 'G5', reason: string): QualityGateResult => ({
  gateId,
  name: gateId === 'G3' ? 'Semantic consistency' : 'Outcome alignment',
  status: 'not_run',
  reason,
  remediation: null,
});

/** G3/G5 placeholders when the AI check has not been run for the current revision. */
export function semanticGatesNotRun(reason = 'AI consistency check has not been run for this version. Not run does not mean passed.'): QualityGateResult[] {
  return [notRun('G3', reason), notRun('G5', reason)];
}

/** Inserts G3 after G2 and G5 after G4 so gates read in ID order. */
export function mergeSemanticGates(base: QualityGateResult[], semantic: QualityGateResult[]): QualityGateResult[] {
  const order = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'];
  return [...base.filter((gate) => gate.gateId !== 'G3' && gate.gateId !== 'G5'), ...semantic]
    .sort((a, b) => order.indexOf(a.gateId) - order.indexOf(b.gateId));
}

export function buildSemanticGatePrompt(draft: PicocWizardDraft): string {
  const lines = PICOC_COMPONENTS.map((component) => {
    if (component === 'comparison' && draft.comparisonNotApplicable) return '- comparison: N/A';
    return `- ${component}: ${selected(draft, component).join('; ') || '(none)'}`;
  }).join('\n');
  return `You check the internal consistency of a systematic literature review PICOC. Do not judge research quality.
Research topic: ${draft.intent.topic}
Review type: ${draft.reviewType ?? '(not chosen)'}
Selected terms:
${lines}

Component definitions:
${PICOC_COMPONENTS.map((component) => `- ${COMPONENT_GUIDE[component]}`).join('\n')}

Tasks:
1. "misplaced": list only terms that clearly belong to a different component (for example a method listed under Population). Use the label exactly as given. Leave the list empty when unsure.
2. "outcomeAlignment": are the Outcome terms things that studies of these Interventions, in this Population and Context, would measure? Give "aligned" (true/false), a one-sentence "reason", and up to 3 "missing" outcome terms that seem expected.
Never mention papers, authors, DOIs, URLs, years, statistics, or claim that a research gap exists.

Respond with JSON only:
{"misplaced":[{"label":"string","component":"population|intervention|comparison|outcome|context","suggestedComponent":"population|intervention|comparison|outcome|context","reason":"string"}],"outcomeAlignment":{"aligned":true,"reason":"string","missing":["string"]}}`;
}

/** Turns validated LLM output into gate results. The AI can only raise Needs Review, never Blocked. */
export function interpretSemanticResponse(raw: unknown, draft: PicocWizardDraft): QualityGateResult[] {
  const parsed = llmResponseSchema.safeParse(raw);
  if (!parsed.success) return semanticGatesNotRun('The AI consistency check returned an unusable response. Not run does not mean passed.');

  const misplaced = parsed.data.misplaced
    .map((entry) => misplacedSchema.safeParse(entry))
    .flatMap((entry) => (entry.success ? [entry.data] : []))
    .filter((entry) => entry.component !== entry.suggestedComponent && !CITATION_PATTERN.test(entry.reason))
    // Only terms that are actually selected in the stated component can be flagged; show the user's label.
    .flatMap((entry) => {
      const label = selected(draft, entry.component).find((candidate) => normalizeTerm(candidate) === normalizeTerm(entry.label));
      return label ? [{ ...entry, label }] : [];
    });

  const g3: QualityGateResult = misplaced.length > 0
    ? {
      gateId: 'G3',
      name: 'Semantic consistency',
      status: 'needs_review',
      reason: `AI suggestion — possibly misplaced: ${misplaced.slice(0, 3)
        .map((entry) => `"${entry.label}" (${COMPONENT_LABELS[entry.component]} → ${COMPONENT_LABELS[entry.suggestedComponent]}: ${entry.reason})`)
        .join('; ')}${misplaced.length > 3 ? `; and ${misplaced.length - 3} more` : ''}.`,
      remediation: { step: misplaced[0].component, action: 'Move or remove the flagged terms if you agree.' },
    }
    : { gateId: 'G3', name: 'Semantic consistency', status: 'passed', reason: 'The AI check found no clearly misplaced terms. This is an AI suggestion, not a verification.', remediation: null };

  const alignment = parsed.data.outcomeAlignment;
  let g5: QualityGateResult;
  if (selected(draft, 'outcome').length === 0) {
    g5 = notRun('G5', 'No Outcome term is selected yet.');
  } else if (!alignment || CITATION_PATTERN.test(alignment.reason)) {
    g5 = notRun('G5', 'The AI check did not return a usable outcome assessment. Not run does not mean passed.');
  } else if (alignment.aligned) {
    g5 = { gateId: 'G5', name: 'Outcome alignment', status: 'passed', reason: `AI suggestion: ${alignment.reason}`, remediation: null };
  } else {
    const missing = alignment.missing.filter((term) => !CITATION_PATTERN.test(term));
    g5 = {
      gateId: 'G5',
      name: 'Outcome alignment',
      status: 'needs_review',
      reason: `AI suggestion: ${alignment.reason}${missing.length ? ` Possibly missing: ${missing.join(', ')}.` : ''}`,
      remediation: { step: 'outcome', action: 'Review whether the outcomes match the interventions.' },
    };
  }
  return [g3, g5];
}

export async function runSemanticGates(llm: LlmJsonClient, draft: PicocWizardDraft): Promise<QualityGateResult[]> {
  const anySelected = PICOC_COMPONENTS.some((component) => selected(draft, component).length > 0);
  if (!anySelected) return semanticGatesNotRun('No PICOC terms are selected yet.');
  try {
    return interpretSemanticResponse(await llm.generateJson(buildSemanticGatePrompt(draft)), draft);
  } catch (error) {
    return semanticGatesNotRun(`AI consistency check unavailable (${describeAiFailure(error).aiError}). Not run does not mean passed.`);
  }
}
