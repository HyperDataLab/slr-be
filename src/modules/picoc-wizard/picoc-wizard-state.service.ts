import { BadRequestError, ConflictError } from '../../shared/errors/app-error.js';
import type { ProjectRole } from '../../middleware/role.middleware.js';
import { createLogger } from '../../config/logger.js';
import { mapLegacyWizardSources } from './picoc-wizard.compatibility.js';
import { diffDecisionEvents, stampDraft } from './picoc-wizard-decision-log.js';
import { evaluatePicocQualityGates } from './picoc-wizard-quality-gate.js';
import { ProviderLlmClient, type LlmJsonClient } from './picoc-llm.client.js';
import {
  mergeSemanticGates,
  PICOC_SEMANTIC_GATE_PROMPT_VERSION,
  runSemanticGates,
  semanticGatesNotRun,
  type SemanticGateRecord,
} from './picoc-semantic-gates.js';
import {
  emptyPicocWizardDraft,
  PICOC_COMPONENTS,
  picocWizardSaveRequestSchema,
  type DecisionEvent,
  type PicocItem,
  type PicocWizardDraft,
  type PicocWizardRecord,
} from './picoc-wizard-state.schemas.js';
import {
  FirestorePicocWizardStateStore,
  type LegacyPicocProjection,
  type PicocWizardStateStore,
} from './picoc-wizard-state.persistence.js';
import {
  buildPicocExport,
  draftOf,
  picocWizardImportRequestSchema,
  renderPicocMarkdown,
  type PicocWizardExport,
} from './picoc-wizard-export.js';

const logger = createLogger('PICOC_WIZARD');

/** Legacy PICOC values were typed by users; scalar strings are kept whole rather than tokenized. */
function legacyItems(component: string, terms: string[]): PicocItem[] {
  const seen = new Set<string>();
  const items: PicocItem[] = [];
  for (const term of terms) {
    const label = term.trim().slice(0, 300);
    const key = label.toLocaleLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    items.push({ id: `legacy-${component}-${items.length + 1}`, label, synonyms: [], origin: 'user', status: 'selected', needsReview: false });
  }
  return items;
}

export function draftFromLegacy(sources: Parameters<typeof mapLegacyWizardSources>[0]): PicocWizardDraft | null {
  let legacy;
  try {
    legacy = mapLegacyWizardSources(sources);
  } catch {
    return null;
  }
  const draft = emptyPicocWizardDraft();
  draft.intent = { topic: legacy.researchTopic, description: legacy.researchObjective.slice(0, 4000) };
  draft.picoc = {
    population: legacyItems('population', legacy.picoc.population),
    intervention: legacyItems('intervention', legacy.picoc.intervention),
    comparison: legacyItems('comparison', legacy.picoc.comparator),
    outcome: legacyItems('outcome', legacy.picoc.outcome),
    context: legacyItems('context', legacy.picoc.context),
  };
  const hasPicoc = PICOC_COMPONENTS.some((component) => draft.picoc[component].length > 0);
  return hasPicoc || draft.intent.topic ? draft : null;
}

/**
 * The title/abstract snapshot is not persisted until the organisation's retention policy is approved
 * (T-04 decision log P-01). The field is still accepted so existing clients keep working.
 */
function withoutInputSnapshot<T extends { researchField: PicocWizardDraft['researchField'] }>(draft: T): T {
  if (!draft.researchField?.inputSnapshot) return draft;
  const { inputSnapshot: _dropped, ...researchField } = draft.researchField;
  return { ...draft, researchField };
}

/**
 * Projection of the wizard PICOC into the legacy documents read by later phases. Only confirmed
 * ("selected") terms are synced; "Not sure" terms are not, and Comparison N/A syncs as empty.
 */
export function legacyPicocProjection(draft: PicocWizardDraft): LegacyPicocProjection {
  const labels = (component: keyof PicocWizardDraft['picoc']) =>
    draft.picoc[component].filter((item) => item.status === 'selected').map((item) => item.label);
  const comparison = draft.comparisonNotApplicable ? [] : labels('comparison');
  const protocolPico = {
    population: labels('population'),
    intervention: labels('intervention'),
    comparison,
    outcome: labels('outcome'),
    context: labels('context'),
  };
  return {
    protocolPico,
    setupPicoc: {
      population: protocolPico.population.join(', '),
      intervention: protocolPico.intervention.join(', '),
      comparator: comparison.join(', '),
      outcome: protocolPico.outcome.join(', '),
      context: protocolPico.context.join(', '),
    },
  };
}

/** Defence in depth for any record written before snapshots were disabled: hide it from non-owners. */
function viewForRole(record: PicocWizardRecord, role: ProjectRole): PicocWizardRecord {
  if (role === 'OWNER' || !record.researchField?.inputSnapshot) return record;
  const { inputSnapshot: _hidden, ...researchField } = record.researchField;
  return { ...record, researchField };
}

export class PicocWizardStateService {
  constructor(
    private readonly store: PicocWizardStateStore = new FirestorePicocWizardStateStore(),
    private readonly now: () => Date = () => new Date(),
    private readonly llm: LlmJsonClient = new ProviderLlmClient(),
  ) {}

  /** G3/G5 come from the on-demand AI check and only count for the revision they evaluated. */
  private toRecord(
    draft: PicocWizardDraft,
    meta: Pick<PicocWizardRecord, 'revision' | 'initializedFrom' | 'createdAt' | 'updatedAt' | 'updatedBy'>,
    semantic: SemanticGateRecord | null = null,
  ): PicocWizardRecord {
    const semanticResults = semantic && meta.revision > 0 && semantic.revision === meta.revision ? semantic.results : semanticGatesNotRun();
    return {
      ...draft,
      ...meta,
      schemaVersion: 2,
      status: 'draft',
      qualityGate: mergeSemanticGates(evaluatePicocQualityGates(draft), semanticResults),
      qualityGateEvaluatedAt: this.now().toISOString(),
    };
  }

  /** Returns the saved wizard, or an unsaved revision-0 draft seeded from legacy PICOC data. */
  async get(projectId: string, role: ProjectRole): Promise<PicocWizardRecord> {
    const [stored, semantic] = await Promise.all([this.store.get(projectId), this.store.getSemanticGates(projectId)]);
    if (stored) {
      const { revision, initializedFrom, createdAt, updatedAt, updatedBy } = stored;
      return viewForRole(this.toRecord(draftOf(stored as never) as PicocWizardDraft, { revision, initializedFrom, createdAt, updatedAt, updatedBy }, semantic), role);
    }

    let legacyDraft: PicocWizardDraft | null = null;
    try {
      legacyDraft = draftFromLegacy(await this.store.getLegacySources(projectId));
    } catch (error) {
      // Opening a project must not fail because of malformed legacy setup data.
      logger.warn({ err: error, projectId }, 'Could not read legacy PICOC sources');
    }
    return this.toRecord(legacyDraft ?? emptyPicocWizardDraft(), {
      revision: 0,
      initializedFrom: legacyDraft ? 'legacy' : 'empty',
      createdAt: null,
      updatedAt: null,
      updatedBy: null,
    });
  }

  async save(projectId: string, actorId: string, body: unknown): Promise<PicocWizardRecord> {
    const parsed = picocWizardSaveRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestError(
        `Invalid PICOC state at ${issue.path.join('.') || 'body'}: ${issue.message}`,
        'PICOC_WIZARD_INVALID_STATE',
      );
    }
    const nowIso = this.now().toISOString();
    const { expectedRevision } = parsed.data;
    const state = withoutInputSnapshot(parsed.data.state);

    return this.store.commit(projectId, expectedRevision, (current) => {
      const revision = (current?.revision ?? 0) + 1;
      const draft = stampDraft(current, state, actorId, nowIso);
      return {
        record: this.toRecord(draft, {
          revision,
          initializedFrom: current?.initializedFrom ?? 'wizard',
          createdAt: current?.createdAt ?? nowIso,
          updatedAt: nowIso,
          updatedBy: actorId,
        }),
        events: diffDecisionEvents(current, draft, actorId, nowIso, revision),
        legacy: legacyPicocProjection(draft),
      };
    });
  }

  /**
   * T-12 P1: runs the AI consistency gates (G3 semantic consistency, G5 outcome alignment) on the
   * saved revision. Results are AI suggestions: Passed / Needs Review / Not Run, never Blocked.
   */
  async runSemanticCheck(projectId: string, expectedRevision: unknown): Promise<PicocWizardRecord> {
    const stored = await this.store.get(projectId);
    if (!stored) throw new BadRequestError('Save the PICOC before running the AI consistency check', 'PICOC_WIZARD_NOT_SAVED');
    if (typeof expectedRevision === 'number' && expectedRevision !== stored.revision) {
      throw new ConflictError('The PICOC changed since it was loaded. Reload before running the AI check.', 'PICOC_WIZARD_REVISION_CONFLICT');
    }
    const results = await runSemanticGates(this.llm, draftOf(stored as never) as PicocWizardDraft);
    await this.store.saveSemanticGates(projectId, {
      revision: stored.revision,
      evaluatedAt: this.now().toISOString(),
      model: this.llm.model,
      promptVersion: PICOC_SEMANTIC_GATE_PROMPT_VERSION,
      results,
    });
    return this.get(projectId, 'OWNER');
  }

  /** T-15: full OWNER export (schema-versioned) with the decision log. */
  async exportJson(projectId: string): Promise<PicocWizardExport> {
    const [record, events] = await Promise.all([this.get(projectId, 'OWNER'), this.listEvents(projectId, 200)]);
    return buildPicocExport(projectId, record, events, this.now());
  }

  async exportMarkdown(projectId: string, role: ProjectRole): Promise<string> {
    return renderPicocMarkdown(await this.get(projectId, role));
  }

  /** Re-imports an exported document as a new revision; server stamps and gates are recomputed. */
  async importDocument(projectId: string, actorId: string, body: unknown): Promise<PicocWizardRecord> {
    const parsed = picocWizardImportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(`Unsupported PICOC export document (expected schema_version picoc-wizard/2)`, 'PICOC_WIZARD_INVALID_IMPORT');
    }
    return this.save(projectId, actorId, {
      expectedRevision: parsed.data.expectedRevision,
      state: draftOf(parsed.data.document.picoc),
    });
  }

  async listEvents(projectId: string, limit = 50): Promise<DecisionEvent[]> {
    return this.store.listEvents(projectId, Math.min(Math.max(limit, 1), 200));
  }
}
