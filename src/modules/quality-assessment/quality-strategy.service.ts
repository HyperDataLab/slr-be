import type { Transaction } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { loadOpenProject } from './quality-project.js';
import {
  buildScopedId,
  hasCriteria,
  normalizeStrategy,
  toChecklistDto,
  toCriterionDto,
  toStrategyDto,
} from './quality-strategy.js';
import type {
  QualityChecklist,
  QualityChecklistDto,
  QualityCriterion,
  QualityCriterionDto,
  QualityStrategy,
  QualityStrategyDto,
} from './quality.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const TEMPLATES_COLLECTION = 'qualityTemplates';
const DEFAULT_STRATEGY_DESCRIPTION = 'Quality Assessment Strategy';

export interface UpsertStrategyInput {
  qaStrategyId?: string | null;
  description: string;
}

export interface ChecklistInput {
  checklistId?: string | null;
  qaStrategyId: string;
  name: string;
}

export interface CriterionInput {
  criterionId?: string | null;
  checklistId: string;
  question: string;
  description?: string;
  weight: number;
}

/**
 * Quality assessment criteria for a project.
 *
 * A project has exactly one QA strategy (1 project = 1 QA process) stored under a deterministic
 * id, so repeated "apply" calls from the UI update it instead of piling up duplicates. Criteria
 * ids are generated here and stay stable, because reviewer scores reference them.
 */
export class QualityStrategyService {
  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  private templatesRef(projectId: string) {
    return this.projectRef(projectId).collection(TEMPLATES_COLLECTION);
  }

  /** Firestore auto id, generated locally (no write). */
  private newId(): string {
    return db.collection('projects').doc().id;
  }

  /** The id of the project's single strategy. */
  strategyIdFor(projectId: string): string {
    return buildScopedId(projectId, 'strategy');
  }

  async listStrategies(projectId: string): Promise<QualityStrategy[]> {
    const snapshot = await this.templatesRef(projectId).get();
    return snapshot.docs.map((doc) => normalizeStrategy(projectId, doc.id, doc.data()));
  }

  async listStrategyDtos(projectId: string): Promise<QualityStrategyDto[]> {
    return (await this.listStrategies(projectId)).map(toStrategyDto);
  }

  async hasCriteria(projectId: string): Promise<boolean> {
    return hasCriteria(await this.listStrategies(projectId));
  }

  /**
   * Criteria define what every score means, so they cannot change once scoring has started or the
   * phase is completed.
   */
  private async assertConfigurable(projectId: string): Promise<void> {
    const projectRef = this.projectRef(projectId);
    await loadOpenProject(projectRef, 'change its criteria');

    const papers = await papersForProject(projectRef).select().get();
    const scored = await Promise.all(papers.docs.map((paper) =>
      paper.ref.collection('qualityAssessments').limit(1).get()));
    if (scored.some((snapshot) => !snapshot.empty)) {
      throw new ConflictError(
        'Quality assessment criteria cannot be changed after reviewers have started scoring',
        'QA_CRITERIA_LOCKED',
      );
    }
  }

  private assertStrategyId(projectId: string, strategyId: string): void {
    if (strategyId !== this.strategyIdFor(projectId)) {
      throw new NotFoundError(`Quality assessment strategy ${strategyId} not found`, 'QA_STRATEGY_NOT_FOUND');
    }
  }

  async upsertStrategy(projectId: string, input: UpsertStrategyInput, userId: string): Promise<QualityStrategyDto> {
    if (input.qaStrategyId) {
      this.assertStrategyId(projectId, input.qaStrategyId);
    }
    await this.assertConfigurable(projectId);

    const templates = this.templatesRef(projectId);
    const strategyId = this.strategyIdFor(projectId);
    const now = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const snapshot = await tx.get(templates);
      const current = snapshot.docs.find((doc) => doc.id === strategyId);

      // Anything else in the collection predates the one-strategy model and has no scoped ids.
      snapshot.docs.filter((doc) => doc.id !== strategyId).forEach((doc) => tx.delete(doc.ref));

      const existing = current ? normalizeStrategy(projectId, strategyId, current.data()) : null;
      const strategy: QualityStrategy = {
        id: strategyId,
        projectId,
        description: input.description || existing?.description || DEFAULT_STRATEGY_DESCRIPTION,
        checklists: existing?.checklists ?? [],
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        createdBy: existing?.createdBy ?? userId,
      };
      tx.set(templates.doc(strategyId), strategy);
      return toStrategyDto(strategy);
    });
  }

  async upsertChecklists(projectId: string, items: ChecklistInput[]): Promise<QualityChecklistDto[]> {
    items.forEach((item) => this.assertStrategyId(projectId, item.qaStrategyId));
    await this.assertConfigurable(projectId);
    const strategyId = this.strategyIdFor(projectId);

    return db.runTransaction(async (tx) => {
      const { ref, strategy } = await this.loadStrategy(tx, projectId, strategyId);
      const checklists = [...strategy.checklists];
      const touched: QualityChecklist[] = [];

      for (const item of items) {
        const byId = item.checklistId ? checklists.findIndex((c) => c.id === item.checklistId) : -1;
        if (item.checklistId && byId === -1) {
          throw new NotFoundError(`Checklist ${item.checklistId} not found`, 'QA_CHECKLIST_NOT_FOUND');
        }

        // The UI sends no id when it re-applies its default checklist; match by name instead of duplicating.
        const index = byId !== -1
          ? byId
          : checklists.findIndex((c) => c.name.toLowerCase() === item.name.toLowerCase());
        if (index !== -1) {
          checklists[index] = { ...checklists[index], name: item.name };
          touched.push(checklists[index]);
        } else {
          const created: QualityChecklist = {
            id: buildScopedId(projectId, 'strategy', this.newId()),
            name: item.name,
            criteria: [],
          };
          checklists.push(created);
          touched.push(created);
        }
      }

      tx.set(ref, { ...strategy, checklists, updatedAt: new Date().toISOString() });
      return touched.map((checklist) => toChecklistDto(strategyId, checklist));
    });
  }

  /**
   * Replaces the criteria of every checklist named in `items` with the submitted list, keeping the
   * id of criteria that are sent back with one. The UI always submits the full list.
   */
  async replaceCriteria(projectId: string, items: CriterionInput[]): Promise<QualityCriterionDto[]> {
    await this.assertConfigurable(projectId);
    const strategyId = this.strategyIdFor(projectId);

    return db.runTransaction(async (tx) => {
      const { ref, strategy } = await this.loadStrategy(tx, projectId, strategyId);
      const submittedIds = items.map((item) => item.criterionId).filter((id): id is string => Boolean(id));
      if (new Set(submittedIds).size !== submittedIds.length) {
        throw new BadRequestError('Duplicate criterionId in request', 'DUPLICATE_CRITERION');
      }

      const checklistIds = [...new Set(items.map((item) => item.checklistId))];
      const resolved = new Map<CriterionInput, QualityCriterion>();
      const checklists = strategy.checklists.map((checklist) => {
        if (!checklistIds.includes(checklist.id)) return checklist;

        const known = new Set(checklist.criteria.map((criterion) => criterion.id));
        const criteria = items
          .filter((item) => item.checklistId === checklist.id)
          .map((item) => {
            if (item.criterionId && !known.has(item.criterionId)) {
              throw new NotFoundError(`Criterion ${item.criterionId} not found`, 'QA_CRITERION_NOT_FOUND');
            }
            const criterion: QualityCriterion = {
              id: item.criterionId || this.newId(),
              question: item.question,
              ...(item.description ? { description: item.description } : {}),
              weight: item.weight,
            };
            resolved.set(item, criterion);
            return criterion;
          });
        return { ...checklist, criteria };
      });

      const missing = checklistIds.find((id) => !strategy.checklists.some((checklist) => checklist.id === id));
      if (missing) {
        throw new NotFoundError(`Checklist ${missing} not found`, 'QA_CHECKLIST_NOT_FOUND');
      }

      tx.set(ref, { ...strategy, checklists, updatedAt: new Date().toISOString() });
      return items.map((item) => toCriterionDto(item.checklistId, resolved.get(item)!));
    });
  }

  /** Project-scoped shortcut used by `POST /projects/:id/quality/templates`. */
  async saveDefaultTemplate(
    projectId: string,
    input: { name: string; description?: string; criteria: Omit<CriterionInput, 'checklistId' | 'criterionId'>[] },
    userId: string,
  ): Promise<QualityStrategyDto> {
    const strategy = await this.upsertStrategy(projectId, { description: input.description ?? input.name }, userId);
    const [checklist] = await this.upsertChecklists(projectId, [{ qaStrategyId: strategy.qaStrategyId, name: input.name }]);
    await this.replaceCriteria(
      projectId,
      input.criteria.map((criterion) => ({ ...criterion, checklistId: checklist.checklistId })),
    );
    const strategies = await this.listStrategies(projectId);
    return toStrategyDto(strategies.find((s) => s.id === strategy.qaStrategyId)!);
  }

  private async loadStrategy(tx: Transaction, projectId: string, strategyId: string) {
    this.assertStrategyId(projectId, strategyId);
    const ref = this.templatesRef(projectId).doc(strategyId);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) {
      throw new NotFoundError(`Quality assessment strategy ${strategyId} not found`, 'QA_STRATEGY_NOT_FOUND');
    }
    return { ref, strategy: normalizeStrategy(projectId, strategyId, snapshot.data()!) };
  }
}
