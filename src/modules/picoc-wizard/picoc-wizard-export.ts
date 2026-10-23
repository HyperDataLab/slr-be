import { z } from 'zod';
import {
  PICOC_COMPONENTS,
  picocWizardDraftSchema,
  type DecisionEvent,
  type PicocWizardDraft,
  type PicocWizardRecord,
} from './picoc-wizard-state.schemas.js';

export const PICOC_EXPORT_SCHEMA_VERSION = 'picoc-wizard/2';

export interface PicocWizardExport {
  schema_version: typeof PICOC_EXPORT_SCHEMA_VERSION;
  exported_at: string;
  project_id: string;
  picoc: PicocWizardRecord;
  decision_log: DecisionEvent[];
}

export const picocWizardImportRequestSchema = z.object({
  expectedRevision: z.number().int().min(0),
  document: z.object({
    schema_version: z.literal(PICOC_EXPORT_SCHEMA_VERSION),
    picoc: z.record(z.unknown()),
  }).passthrough(),
}).strict();

const DRAFT_KEYS = Object.keys(picocWizardDraftSchema.innerType().shape) as Array<keyof PicocWizardDraft>;

/** Client-editable part of a stored/exported record; server metadata and gate results are dropped. */
export function draftOf(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(DRAFT_KEYS.filter((key) => key in record).map((key) => [key, record[key]]));
}

export function buildPicocExport(projectId: string, record: PicocWizardRecord, events: DecisionEvent[], now: Date): PicocWizardExport {
  return {
    schema_version: PICOC_EXPORT_SCHEMA_VERSION,
    exported_at: now.toISOString(),
    project_id: projectId,
    picoc: record,
    decision_log: events,
  };
}

const COMPONENT_TITLES = {
  population: 'Population',
  intervention: 'Intervention',
  comparison: 'Comparison',
  outcome: 'Outcome',
  context: 'Context',
} as const;
const ORIGIN_LABELS = { openalex: 'OpenAlex', ai: 'AI suggestion', storage: 'Saved suggestion', default: 'General starter term', user: 'Added by researcher' } as const;
const STATUS_LABELS = { passed: 'Passed', needs_review: 'Needs Review', blocked: 'Blocked', not_run: 'Not Run' } as const;

const escapeCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Markdown in P–I–C–O–C order. Every term carries its provenance; nothing is labelled as verified. */
export function renderPicocMarkdown(record: PicocWizardRecord): string {
  const lines: string[] = ['# PICOC (Draft)', ''];
  lines.push(`- Research topic: ${record.intent.topic || '_not set_'}`);
  if (record.intent.description) lines.push(`- Description: ${record.intent.description}`);
  lines.push(`- Review type: ${record.reviewType ?? '_not chosen_'}`);
  const field = record.researchField;
  if (field) {
    const path = [field.domain?.label, field.field?.label, field.subfield?.label, field.topic.label].filter(Boolean).join(' → ');
    const source = field.source === 'openalex_suggestion' ? `OpenAlex classifier v${field.classifierVersion}` : 'chosen manually from the OpenAlex taxonomy';
    lines.push(`- Research field: ${path} (${source})`);
  } else {
    lines.push('- Research field: _not confirmed_');
  }
  const keywords = record.keywords.filter((keyword) => keyword.kept);
  if (keywords.length) lines.push(`- Keywords: ${keywords.map((keyword) => keyword.label).join(', ')}`);
  lines.push('');

  for (const component of PICOC_COMPONENTS) {
    lines.push(`## ${COMPONENT_TITLES[component]}`, '');
    if (component === 'comparison' && record.comparisonNotApplicable) {
      lines.push(`N/A — ${record.comparisonNotApplicable.reason}`, '');
      continue;
    }
    const items = record.picoc[component];
    if (!items.length) {
      lines.push('_No terms selected._', '');
      continue;
    }
    for (const item of items) {
      const synonyms = item.synonyms.length ? ` (synonyms: ${item.synonyms.join(', ')})` : '';
      const flags = [item.status === 'unsure' ? 'not sure' : null, item.needsReview ? 'needs review' : null].filter(Boolean);
      lines.push(`- ${item.label}${synonyms} — ${ORIGIN_LABELS[item.origin]}${flags.length ? ` — ${flags.join(', ')}` : ''}`);
    }
    lines.push('');
  }

  lines.push('## Quality gate', '', '| Gate | Status | Reason |', '|---|---|---|');
  for (const gate of record.qualityGate) {
    lines.push(`| ${gate.gateId} ${gate.name} | ${STATUS_LABELS[gate.status]} | ${escapeCell(gate.reason)} |`);
  }
  lines.push('');
  return lines.join('\n');
}
