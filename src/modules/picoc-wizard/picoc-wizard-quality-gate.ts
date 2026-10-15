import type {
  PicocComponent,
  PicocWizardDraft,
  QualityGateResult,
  WizardStep,
} from './picoc-wizard-state.schemas.js';

// Wizard order for remediation: the first unresolved step the user should revisit.
const CORE_COMPONENTS: PicocComponent[] = ['context', 'population', 'intervention', 'outcome'];
const COMPONENT_LABELS: Record<PicocComponent, string> = {
  population: 'Population',
  intervention: 'Intervention',
  comparison: 'Comparison',
  outcome: 'Outcome',
  context: 'Context',
};

// Scope-breadth heuristic thresholds. They trigger a warning only, never a verdict.
const BROAD_COMPONENT_TERMS = 6;
const BROAD_TOTAL_TERMS = 20;

const selectedCount = (draft: PicocWizardDraft, component: PicocComponent) =>
  draft.picoc[component].filter((item) => item.status === 'selected').length;

function researchIntentGate(draft: PicocWizardDraft): QualityGateResult {
  const base = { gateId: 'G1' as const, name: 'Research intent' };
  if (!draft.intent.topic.trim()) {
    return { ...base, status: 'blocked', reason: 'The research topic is missing.', remediation: { step: 'intent', action: 'Enter the research topic.' } };
  }
  if (!draft.researchField) {
    return { ...base, status: 'needs_review', reason: 'The research field has not been confirmed.', remediation: { step: 'field', action: 'Confirm an OpenAlex topic or choose one manually.' } };
  }
  return { ...base, status: 'passed', reason: 'Topic entered and research field confirmed.', remediation: null };
}

function coreCompletenessGate(draft: PicocWizardDraft): QualityGateResult {
  const base = { gateId: 'G2' as const, name: 'Core completeness' };
  const missing = CORE_COMPONENTS.filter((component) => selectedCount(draft, component) === 0);
  if (missing.length > 0) {
    return {
      ...base,
      status: 'blocked',
      reason: `No confirmed term for: ${missing.map((component) => COMPONENT_LABELS[component]).join(', ')}. "Not sure" does not count as a selection.`,
      remediation: { step: missing[0], action: `Select or add at least one ${COMPONENT_LABELS[missing[0]]} term.` },
    };
  }

  const pending = (['context', 'population', 'intervention', 'outcome', 'comparison'] as PicocComponent[])
    .find((component) => draft.picoc[component].some((item) => item.status === 'unsure' || item.needsReview));
  if (pending) {
    return {
      ...base,
      status: 'needs_review',
      reason: `${COMPONENT_LABELS[pending]} has terms marked "Not sure" or flagged for review after an earlier step changed.`,
      remediation: { step: pending, action: `Keep, edit, or remove the flagged ${COMPONENT_LABELS[pending]} terms.` },
    };
  }
  return { ...base, status: 'passed', reason: 'Population, Intervention, Outcome, and Context each have a confirmed term.', remediation: null };
}

function scopeBreadthGate(draft: PicocWizardDraft): QualityGateResult {
  const base = { gateId: 'G4' as const, name: 'Scope breadth' };
  const broad = CORE_COMPONENTS.find((component) => selectedCount(draft, component) > BROAD_COMPONENT_TERMS);
  const total = CORE_COMPONENTS.reduce((sum, component) => sum + selectedCount(draft, component), 0);
  if (broad || total > BROAD_TOTAL_TERMS) {
    const step: WizardStep = broad ?? 'review';
    return {
      ...base,
      status: 'needs_review',
      reason: broad
        ? `${COMPONENT_LABELS[broad]} has many selected terms, which may indicate a broad scope. This is a heuristic warning, not a judgement.`
        : 'Many terms are selected overall, which may indicate a broad scope. This is a heuristic warning, not a judgement.',
      remediation: { step, action: 'Consider whether every term is needed for this review.' },
    };
  }
  return { ...base, status: 'passed', reason: 'No breadth warning from the term-count heuristic.', remediation: null };
}

function comparisonGate(draft: PicocWizardDraft): QualityGateResult {
  const base = { gateId: 'G6' as const, name: 'Comparison' };
  if (selectedCount(draft, 'comparison') > 0) {
    return { ...base, status: 'passed', reason: 'A comparator is selected.', remediation: null };
  }
  if (draft.comparisonNotApplicable) {
    if (draft.reviewType === 'comparative') {
      return {
        ...base,
        status: 'needs_review',
        reason: 'Comparison is N/A, but a comparative review normally needs a comparator.',
        remediation: { step: 'comparison', action: 'Add a comparator or change the review type.' },
      };
    }
    if (!draft.reviewType) {
      return { ...base, status: 'needs_review', reason: 'Comparison is N/A but no review type is selected.', remediation: { step: 'intent', action: 'Choose the review type.' } };
    }
    return { ...base, status: 'passed', reason: 'Comparison is N/A with a stated reason.', remediation: null };
  }
  return {
    ...base,
    status: 'needs_review',
    reason: draft.reviewType === 'comparative'
      ? 'A comparative review has no comparator and no N/A reason.'
      : 'No comparator is selected and Comparison is not marked N/A.',
    remediation: { step: 'comparison', action: 'Select a comparator, or mark Comparison as N/A with a reason.' },
  };
}

function searchFeasibilityGate(): QualityGateResult {
  return {
    gateId: 'G7',
    name: 'Search feasibility',
    status: 'not_run',
    reason: 'No literature search has been run in this module. Not run does not mean passed.',
    remediation: null,
  };
}

/** Basic gates (handoff T-12). There is deliberately no aggregate score; a draft can always be saved. */
export function evaluatePicocQualityGates(draft: PicocWizardDraft): QualityGateResult[] {
  return [
    researchIntentGate(draft),
    coreCompletenessGate(draft),
    scopeBreadthGate(draft),
    comparisonGate(draft),
    searchFeasibilityGate(),
  ];
}
