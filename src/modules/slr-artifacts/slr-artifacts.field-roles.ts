import type { ExtractionField, ExtractionSection } from '../data-extraction/extraction.types.js';
import type { FieldRole, FieldRoleSource } from './slr-artifacts.types.js';

/** Roles of the built-in extraction presets, keyed by the preset field key (`preset_{presetId}_{key}`). */
const PRESET_KEY_ROLES: Record<string, FieldRole | null> = {
  main_findings: 'finding',
  quantitative_results: 'finding',
  conclusions: 'conclusion',
  outcomes_metrics: 'outcome',
  performance_metrics: 'outcome',
  limitations: 'limitation',
  threats_to_validity: 'limitation',
  population_context: 'population_context',
  application_domain: 'context',
  study_type: 'study_design',
  publication_year: 'publication_year',
  baseline_comparator: 'comparator',
  microservice_patterns: 'topic',
  // Reviewer-typed provenance notes are not verified source text, so they never act as evidence.
  evidence_quote: null,
  evidence_location: null,
  evidence_quote_location: null,
};

/** Field names of a PICOC section. */
const PICOC_ROLES: Array<[RegExp, FieldRole]> = [
  [/\bpopulation\b/i, 'population_context'],
  [/\binterventions?\b/i, 'intervention'],
  [/\bcompar(ison|ator)s?\b/i, 'comparator'],
  [/\boutcomes?\b/i, 'outcome'],
  [/\bcontext\b/i, 'context'],
];

/** Ordered: the first match wins, so "Population / context" is a population field. */
const NAME_HEURISTICS: Array<[RegExp, FieldRole]> = [
  [/\b(effect direction|direction of (the )?effect)\b/i, 'effect_direction'],
  [/\b(main )?findings?\b|\bresults?\b/i, 'finding'],
  [/\bconclusions?\b/i, 'conclusion'],
  [/\blimitations?\b|\bthreats?\b/i, 'limitation'],
  [/\bmechanisms?\b|\bmediat(or|ors|ing)\b/i, 'mechanism'],
  [/\bmoderat(or|ors|ing)\b/i, 'moderator'],
  [/\bpopulation\b|\bparticipants?\b|\bsample\b|\bsubjects?\b/i, 'population_context'],
  [/\binterventions?\b|\btreatments?\b/i, 'intervention'],
  [/\bcomparators?\b|\bcomparison\b|\bbaseline\b|\bcontrol group\b/i, 'comparator'],
  [/\boutcomes?\b|\bmetrics?\b/i, 'outcome'],
  [/\bimplementation\b/i, 'implementation_condition'],
  [/\bstudy (type|design)\b|\bresearch (design|method)\b|\bmethodology\b/i, 'study_design'],
  [/\b(publication )?year\b/i, 'publication_year'],
  [/\bcontext\b|\bsetting\b|\bdomain\b/i, 'context'],
];

export interface ResolvedFieldRole {
  role: FieldRole | null;
  source: FieldRoleSource;
}

function presetRole(fieldId: string): ResolvedFieldRole | null {
  if (!fieldId.startsWith('preset_')) return null;
  const key = Object.keys(PRESET_KEY_ROLES).find((candidate) => fieldId.endsWith(`_${candidate}`));
  return key === undefined ? null : { role: PRESET_KEY_ROLES[key], source: 'preset' };
}

const matchName = (rules: Array<[RegExp, FieldRole]>, name: string): FieldRole | null =>
  rules.find(([pattern]) => pattern.test(name))?.[1] ?? null;

/**
 * The synthesis role of a template field. An explicit mapping always wins (`null` there means "do not
 * use this field"), then the built-in preset keys, then PICOC section names, then field-name heuristics.
 * The source is kept so A10 can show how every field was interpreted.
 */
export function resolveFieldRole(
  field: Pick<ExtractionField, 'fieldId' | 'name'>,
  section: Pick<ExtractionSection, 'isPicoc'>,
  explicit: Record<string, FieldRole | null> | undefined,
): ResolvedFieldRole {
  const fieldId = field.fieldId ?? '';
  if (explicit && Object.prototype.hasOwnProperty.call(explicit, fieldId)) {
    return { role: explicit[fieldId] ?? null, source: 'explicit' };
  }
  const preset = presetRole(fieldId);
  if (preset) return preset;
  if (section.isPicoc) {
    const role = matchName(PICOC_ROLES, field.name);
    if (role) return { role, source: 'picoc_section' };
  }
  const role = matchName(NAME_HEURISTICS, field.name);
  return role ? { role, source: 'name_heuristic' } : { role: null, source: 'unmapped' };
}
