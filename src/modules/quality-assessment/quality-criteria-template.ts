/**
 * Templates of quality assessment criteria that a leader can start from. They live in Firestore
 * (`qualityCriteriaTemplates`), not in code, so the question sets can be curated and cited.
 *
 * - `SYSTEM` templates are shared by everyone and managed by global administrators.
 * - `USER` templates are private to the user who saved them.
 */
export type TemplateScope = 'SYSTEM' | 'USER';

export interface TemplateCriterion {
  question: string;
  description?: string;
  weight: number;
}

export interface QualityCriteriaTemplate {
  id: string;
  name: string;
  description: string;
  /** Where the question set comes from (citation or link). `null` when nobody documented it. */
  source: string | null;
  scope: TemplateScope;
  ownerId: string | null;
  criteria: TemplateCriterion[];
  createdAt: string;
  updatedAt: string;
}

export interface TemplateActor {
  uid: string;
  isAdmin: boolean;
}

export const MAX_USER_TEMPLATES = 50;

export const canManageTemplate = (template: QualityCriteriaTemplate, actor: TemplateActor): boolean =>
  actor.isAdmin || (template.scope === 'USER' && template.ownerId === actor.uid);

const toWeight = (value: unknown): number => {
  const weight = Number(value);
  return Number.isFinite(weight) && weight > 0 ? weight : 1;
};

export const normalizeTemplate = (id: string, data: Record<string, unknown>): QualityCriteriaTemplate => {
  const createdAt = String(data.createdAt ?? '');
  return {
    id,
    name: String(data.name ?? ''),
    description: String(data.description ?? ''),
    source: data.source ? String(data.source) : null,
    scope: data.scope === 'SYSTEM' ? 'SYSTEM' : 'USER',
    ownerId: data.ownerId ? String(data.ownerId) : null,
    criteria: (Array.isArray(data.criteria) ? data.criteria : []).map((raw: Record<string, unknown>) => ({
      question: String(raw.question ?? ''),
      ...(raw.description ? { description: String(raw.description) } : {}),
      weight: toWeight(raw.weight),
    })),
    createdAt,
    updatedAt: String(data.updatedAt ?? createdAt),
  };
};

/** System templates first, then the user's own, each group sorted by name. */
export const sortTemplates = (templates: QualityCriteriaTemplate[]): QualityCriteriaTemplate[] =>
  [...templates].sort((a, b) =>
    (a.scope === b.scope ? 0 : a.scope === 'SYSTEM' ? -1 : 1) || a.name.localeCompare(b.name));

export const toTemplateDto = (template: QualityCriteriaTemplate, actor: TemplateActor) => ({
  id: template.id,
  name: template.name,
  description: template.description,
  source: template.source,
  scope: template.scope,
  canEdit: canManageTemplate(template, actor),
  criteria: template.criteria.map((criterion) => ({
    question: criterion.question,
    description: criterion.description ?? null,
    weight: criterion.weight,
  })),
});
