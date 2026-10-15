import { BadRequestError } from '../../shared/errors/app-error.js';
import type { ProjectRole } from '../../middleware/role.middleware.js';
import { createLogger } from '../../config/logger.js';
import { mapLegacyWizardSources } from './picoc-wizard.compatibility.js';
import { diffDecisionEvents, stampDraft } from './picoc-wizard-decision-log.js';
import { evaluatePicocQualityGates } from './picoc-wizard-quality-gate.js';
import {
  emptyPicocWizardDraft,
  PICOC_COMPONENTS,
  picocWizardSaveRequestSchema,
  type DecisionEvent,
  type PicocItem,
  type PicocWizardDraft,
  type PicocWizardRecord,
} from './picoc-wizard-state.schemas.js';
import { FirestorePicocWizardStateStore, type PicocWizardStateStore } from './picoc-wizard-state.persistence.js';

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

/** Members other than the OWNER never see the submitted title/abstract snapshot. */
function viewForRole(record: PicocWizardRecord, role: ProjectRole): PicocWizardRecord {
  if (role === 'OWNER' || !record.researchField?.inputSnapshot) return record;
  const { inputSnapshot: _hidden, ...researchField } = record.researchField;
  return { ...record, researchField };
}

export class PicocWizardStateService {
  constructor(
    private readonly store: PicocWizardStateStore = new FirestorePicocWizardStateStore(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private toRecord(draft: PicocWizardDraft, meta: Pick<PicocWizardRecord, 'revision' | 'initializedFrom' | 'createdAt' | 'updatedAt' | 'updatedBy'>): PicocWizardRecord {
    return {
      ...draft,
      ...meta,
      schemaVersion: 2,
      status: 'draft',
      qualityGate: evaluatePicocQualityGates(draft),
      qualityGateEvaluatedAt: this.now().toISOString(),
    };
  }

  /** Returns the saved wizard, or an unsaved revision-0 draft seeded from legacy PICOC data. */
  async get(projectId: string, role: ProjectRole): Promise<PicocWizardRecord> {
    const stored = await this.store.get(projectId);
    if (stored) {
      const { schemaVersion: _v, revision, initializedFrom, createdAt, updatedAt, updatedBy, qualityGate: _g, qualityGateEvaluatedAt: _e, status: _s, ...draft } = stored;
      return viewForRole(this.toRecord(draft, { revision, initializedFrom, createdAt, updatedAt, updatedBy }), role);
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
    const { expectedRevision, state } = parsed.data;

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
      };
    });
  }

  async listEvents(projectId: string, limit = 50): Promise<DecisionEvent[]> {
    return this.store.listEvents(projectId, Math.min(Math.max(limit, 1), 200));
  }
}
