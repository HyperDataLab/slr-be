import { db } from '../../config/firebase.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  canManageTemplate,
  MAX_USER_TEMPLATES,
  normalizeTemplate,
  sortTemplates,
  type QualityCriteriaTemplate,
  type TemplateActor,
  type TemplateCriterion,
  type TemplateScope,
} from './quality-criteria-template.js';

const COLLECTION = 'qualityCriteriaTemplates';

export interface TemplateInput {
  name: string;
  description: string;
  source?: string | null;
  criteria: TemplateCriterion[];
}

export class QualityCriteriaTemplateService {
  private collection() {
    return db.collection(COLLECTION);
  }

  /** Everything the user may start from: all system templates plus their own. */
  async list(actor: TemplateActor): Promise<QualityCriteriaTemplate[]> {
    const [system, own] = await Promise.all([
      this.collection().where('scope', '==', 'SYSTEM').get(),
      this.collection().where('ownerId', '==', actor.uid).get(),
    ]);
    const byId = new Map<string, QualityCriteriaTemplate>();
    [...system.docs, ...own.docs].forEach((doc) => byId.set(doc.id, normalizeTemplate(doc.id, doc.data())));
    return sortTemplates([...byId.values()]);
  }

  async create(actor: TemplateActor, input: TemplateInput & { scope: TemplateScope }): Promise<QualityCriteriaTemplate> {
    if (input.scope === 'SYSTEM' && !actor.isAdmin) {
      throw new ForbiddenError('Only administrators can create system templates', 'TEMPLATE_SYSTEM_FORBIDDEN');
    }
    if (input.scope === 'USER') {
      const mine = await this.collection().where('ownerId', '==', actor.uid).get();
      if (mine.size >= MAX_USER_TEMPLATES) {
        throw new ConflictError(`You can keep at most ${MAX_USER_TEMPLATES} templates`, 'TEMPLATE_LIMIT');
      }
    }

    const ref = this.collection().doc();
    const now = new Date().toISOString();
    const template: QualityCriteriaTemplate = {
      id: ref.id,
      name: input.name,
      description: input.description,
      source: input.source || null,
      scope: input.scope,
      ownerId: input.scope === 'USER' ? actor.uid : null,
      criteria: input.criteria,
      createdAt: now,
      updatedAt: now,
    };
    await ref.set(template);
    return template;
  }

  private async loadManageable(id: string, actor: TemplateActor) {
    const ref = this.collection().doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      throw new NotFoundError('Criteria template not found', 'TEMPLATE_NOT_FOUND');
    }
    const template = normalizeTemplate(snapshot.id, snapshot.data() ?? {});
    if (!canManageTemplate(template, actor)) {
      throw new ForbiddenError('You cannot change this template', 'TEMPLATE_FORBIDDEN');
    }
    return { ref, template };
  }

  async update(id: string, actor: TemplateActor, input: TemplateInput): Promise<QualityCriteriaTemplate> {
    const { ref, template } = await this.loadManageable(id, actor);
    const updated: QualityCriteriaTemplate = {
      ...template,
      name: input.name,
      description: input.description,
      source: input.source || null,
      criteria: input.criteria,
      updatedAt: new Date().toISOString(),
    };
    await ref.set(updated);
    return updated;
  }

  async remove(id: string, actor: TemplateActor): Promise<void> {
    const { ref } = await this.loadManageable(id, actor);
    await ref.delete();
  }
}
