import {
  PICOC_COMPONENTS,
  type DecisionEvent,
  type PicocItem,
  type PicocWizardDraft,
} from './picoc-wizard-state.schemas.js';

/**
 * Replaces client-supplied actor/time stamps with server values. A stamp is kept only while the
 * underlying decision (item status, confirmed topic, N/A reason) is unchanged.
 */
export function stampDraft(
  before: PicocWizardDraft | null,
  after: PicocWizardDraft,
  actorId: string,
  nowIso: string,
): PicocWizardDraft {
  const picoc = { ...after.picoc };
  for (const component of PICOC_COMPONENTS) {
    const previous = new Map((before?.picoc[component] ?? []).map((item) => [item.id, item]));
    picoc[component] = after.picoc[component].map((item) => {
      const prior = previous.get(item.id);
      const unchanged = prior && prior.status === item.status && prior.label === item.label;
      return {
        ...item,
        selectedBy: unchanged ? prior.selectedBy : actorId,
        selectedAt: unchanged ? prior.selectedAt : nowIso,
      };
    });
  }

  let researchField = after.researchField;
  if (researchField) {
    const prior = before?.researchField;
    const unchanged = prior && prior.topic.id === researchField.topic.id && prior.source === researchField.source;
    researchField = {
      ...researchField,
      confirmedBy: unchanged ? prior.confirmedBy : actorId,
      confirmedAt: unchanged ? prior.confirmedAt : nowIso,
    };
  }

  let comparisonNotApplicable = after.comparisonNotApplicable;
  if (comparisonNotApplicable) {
    const prior = before?.comparisonNotApplicable;
    const unchanged = prior && prior.reason === comparisonNotApplicable.reason;
    comparisonNotApplicable = {
      ...comparisonNotApplicable,
      setBy: unchanged ? prior.setBy : actorId,
      setAt: unchanged ? prior.setAt : nowIso,
    };
  }

  return { ...after, picoc, researchField, comparisonNotApplicable };
}

const itemSummary = ({ id, label, status, origin }: PicocItem) => ({ id, label, status, origin });

/** Decision log entries for one save (handoff T-13): who changed which choice, when, and from which source. */
export function diffDecisionEvents(
  before: PicocWizardDraft | null,
  after: PicocWizardDraft,
  actorId: string,
  nowIso: string,
  revision: number,
): DecisionEvent[] {
  const events: DecisionEvent[] = [];
  const push = (event: Omit<DecisionEvent, 'actorId' | 'at' | 'revision' | 'reason'> & { reason?: string | null }) =>
    events.push({ reason: null, ...event, actorId, at: nowIso, revision });

  for (const component of PICOC_COMPONENTS) {
    const previous = new Map((before?.picoc[component] ?? []).map((item) => [item.id, item]));
    const current = new Map(after.picoc[component].map((item) => [item.id, item]));

    for (const item of after.picoc[component]) {
      const prior = previous.get(item.id);
      if (!prior) {
        const action = item.origin === 'user'
          ? 'custom_item_added'
          : item.status === 'unsure' ? 'item_marked_unsure' : 'item_selected';
        push({ action, component, source: item.origin, before: null, after: itemSummary(item) });
      } else if (prior.status !== item.status) {
        push({
          action: item.status === 'unsure' ? 'item_marked_unsure' : 'item_selected',
          component,
          source: item.origin,
          before: itemSummary(prior),
          after: itemSummary(item),
        });
      } else if (prior.label !== item.label) {
        push({ action: 'item_edited', component, source: 'user', before: itemSummary(prior), after: itemSummary(item) });
      }
    }
    for (const prior of before?.picoc[component] ?? []) {
      if (!current.has(prior.id)) {
        push({ action: 'item_deselected', component, source: prior.origin, before: itemSummary(prior), after: null });
      }
    }
  }

  const priorField = before?.researchField ?? null;
  const field = after.researchField;
  if (field && (!priorField || priorField.topic.id !== field.topic.id || priorField.source !== field.source)) {
    push({
      action: priorField ? 'field_changed' : 'field_confirmed',
      component: null,
      source: field.source === 'openalex_suggestion' ? 'openalex' : 'user',
      before: priorField ? { topic: priorField.topic, source: priorField.source } : null,
      after: { topic: field.topic, source: field.source, classifierVersion: field.classifierVersion },
    });
  } else if (!field && priorField) {
    push({ action: 'field_cleared', component: null, source: 'user', before: { topic: priorField.topic }, after: null });
  }

  const priorNa = before?.comparisonNotApplicable ?? null;
  const na = after.comparisonNotApplicable;
  if (na && na.reason !== priorNa?.reason) {
    push({ action: 'comparison_na_set', component: 'comparison', source: 'user', before: priorNa?.reason ?? null, after: na.reason, reason: na.reason });
  } else if (!na && priorNa) {
    push({ action: 'comparison_na_cleared', component: 'comparison', source: 'user', before: priorNa.reason, after: null });
  }

  if ((before?.reviewType ?? null) !== after.reviewType) {
    push({ action: 'review_type_changed', component: null, source: 'user', before: before?.reviewType ?? null, after: after.reviewType });
  }

  if (before && (before.intent.topic !== after.intent.topic || before.intent.description !== after.intent.description)) {
    push({ action: 'research_intent_changed', component: null, source: 'user', before: { topic: before.intent.topic }, after: { topic: after.intent.topic } });
  }

  const priorKeywords = new Map((before?.keywords ?? []).map((keyword) => [keyword.label.toLocaleLowerCase(), keyword]));
  for (const keyword of after.keywords) {
    const prior = priorKeywords.get(keyword.label.toLocaleLowerCase());
    const summary = { label: keyword.label, origin: keyword.origin, kept: keyword.kept };
    if (!prior && keyword.origin === 'user') {
      push({ action: 'custom_keyword_added', component: null, source: 'user', before: null, after: summary });
    } else if (prior && prior.kept !== keyword.kept) {
      push({ action: keyword.kept ? 'keyword_kept' : 'keyword_removed', component: null, source: keyword.origin, before: { ...summary, kept: prior.kept }, after: summary });
    }
  }

  return events;
}
