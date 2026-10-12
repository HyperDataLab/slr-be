import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { ForbiddenError, NotFoundError, BadRequestError } from '../../shared/errors/app-error.js';
import { ProtocolService, type ProtocolData } from '../protocol/protocol.service.js';
import { getProjectIdFromStudySelectionId } from './study-selection.service.js';
import type {
  ExclusionCriterionDto,
  InclusionCriterionDto,
  SelectionCriteriaGroup,
  SelectionCriteriaGroupInput,
  SelectionCriteriaSaveInput,
  SelectionCriteriaSuggestion,
} from './selection-criteria.types.js';

type ProjectRecord = {
  ownerId?: unknown;
  name?: unknown;
  title?: unknown;
};

type CriteriaGroupDocument = SelectionCriteriaGroup & {
  rawJson?: string;
};

const COLLECTION = 'selectionCriteria';

const normalizeRule = (value: string) => value.trim().replace(/\s+/g, ' ');

const stableId = (prefix: string, value: string) =>
  `${prefix}-${createHash('sha1').update(value).digest('hex').slice(0, 12)}`;

export function flattenCriteriaGroups(groups: SelectionCriteriaGroupInput[]) {
  const inclusionCriteria: Array<{ id: string; code: string; description: string }> = [];
  const exclusionCriteria: Array<{ id: string; code: string; description: string }> = [];
  const seenInclusion = new Set<string>();
  const seenExclusion = new Set<string>();

  for (const group of groups) {
    for (const rawRule of group.inclusionCriteria || []) {
      const description = normalizeRule(rawRule);
      const key = description.toLocaleLowerCase();
      if (!description || seenInclusion.has(key)) continue;
      seenInclusion.add(key);
      inclusionCriteria.push({
        id: stableId('ic', key),
        code: `IC${inclusionCriteria.length + 1}`,
        description,
      });
    }

    for (const rawRule of group.exclusionCriteria || []) {
      const description = normalizeRule(rawRule);
      const key = description.toLocaleLowerCase();
      if (!description || seenExclusion.has(key)) continue;
      seenExclusion.add(key);
      exclusionCriteria.push({
        id: stableId('ec', key),
        code: `EC${exclusionCriteria.length + 1}`,
        description,
      });
    }
  }

  return { inclusionCriteria, exclusionCriteria };
}

const toGroup = (
  processId: string,
  index: number,
  group: SelectionCriteriaGroupInput,
  rawJson: string,
  updatedAt: string,
): CriteriaGroupDocument => {
  const criteriaId = `criteria-${index + 1}`;
  const inclusionCriteria: InclusionCriterionDto[] = (group.inclusionCriteria || [])
    .map(normalizeRule)
    .filter(Boolean)
    .map((rule, ruleIndex) => ({
      inclusionId: `${criteriaId}-inclusion-${ruleIndex + 1}`,
      criteriaId,
      rule,
    }));
  const exclusionCriteria: ExclusionCriterionDto[] = (group.exclusionCriteria || [])
    .map(normalizeRule)
    .filter(Boolean)
    .map((rule, ruleIndex) => ({
      exclusionId: `${criteriaId}-exclusion-${ruleIndex + 1}`,
      criteriaId,
      rule,
    }));

  return {
    criteriaId,
    studySelectionProcessId: processId,
    description: normalizeRule(group.description || '') || null,
    inclusionCriteria,
    exclusionCriteria,
    rawJson,
    updatedAt,
  };
};

export class SelectionCriteriaService {
  private protocolService = new ProtocolService();

  private async assertProjectAccess(projectId: string, userId: string, isGlobalAdmin: boolean, ownerOnly = false) {
    const projectRef = db.collection('projects').doc(projectId);
    const projectSnapshot = await projectRef.get();
    if (!projectSnapshot.exists) throw new NotFoundError('Project not found');
    if (isGlobalAdmin) return { projectRef, project: projectSnapshot.data() as ProjectRecord };

    const project = projectSnapshot.data() as ProjectRecord;
    if (project.ownerId === userId) return { projectRef, project };

    const memberSnapshot = await projectRef.collection('members').doc(userId).get();
    const role = normalizeProjectRole(memberSnapshot.data()?.role);
    if (!memberSnapshot.exists || !role) {
      throw new ForbiddenError('You are not a member of this project');
    }
    if (ownerOnly && role !== 'OWNER') {
      throw new ForbiddenError('Only the project owner can update selection criteria');
    }
    return { projectRef, project };
  }

  async getByProcessId(processId: string, userId: string, isGlobalAdmin: boolean) {
    const projectId = getProjectIdFromStudySelectionId(processId);
    const { projectRef } = await this.assertProjectAccess(projectId, userId, isGlobalAdmin);
    const snapshot = await projectRef.collection(COLLECTION).get();
    const groups = snapshot.docs
      .map((doc) => doc.data() as CriteriaGroupDocument)
      .filter((group) => group.studySelectionProcessId === processId)
      .sort((left, right) => left.criteriaId.localeCompare(right.criteriaId));
    if (groups.length > 0) return groups;

    // Projects imported from OSF or created before this feature may only have
    // the flattened protocol arrays. Keep the Review workspace readable.
    try {
      const protocol = await this.protocolService.getProtocol(projectId);
      return this.groupsFromProtocol(processId, protocol);
    } catch (error) {
      if (error instanceof NotFoundError) return [];
      throw error;
    }
  }

  async generateSuggestions(processId: string, userId: string, isGlobalAdmin: boolean) {
    const projectId = getProjectIdFromStudySelectionId(processId);
    await this.assertProjectAccess(projectId, userId, isGlobalAdmin);
    let protocol: ProtocolData;
    try {
      protocol = await this.protocolService.getProtocol(projectId);
    } catch (error) {
      if (error instanceof NotFoundError) {
        protocol = {
          researchQuestions: [],
          pico: { population: [], intervention: [], comparison: [], outcome: [], context: [] },
          inclusionCriteria: [],
          exclusionCriteria: [],
          updatedAt: new Date().toISOString(),
        };
      } else {
        throw error;
      }
    }

    const suggestion: SelectionCriteriaSuggestion = {
      description: 'Protocol eligibility criteria',
      inclusionCriteria: protocol.inclusionCriteria.length > 0
        ? protocol.inclusionCriteria.map((criterion) => ({ text: criterion.description, sources: [] as [] }))
        : [{ text: 'The study directly addresses the review research questions and scope.', sources: [] }],
      exclusionCriteria: protocol.exclusionCriteria.length > 0
        ? protocol.exclusionCriteria.map((criterion) => ({ text: criterion.description, sources: [] as [] }))
        : [{ text: 'The study does not address the review research questions or scope.', sources: [] }],
    };

    return {
      rawJson: JSON.stringify({ criteriaGroups: [suggestion] }, null, 2),
      criteriaGroups: [suggestion],
    };
  }

  async save(input: SelectionCriteriaSaveInput, userId: string, isGlobalAdmin: boolean) {
    const processId = input.studySelectionProcessId.trim();
    const projectId = getProjectIdFromStudySelectionId(processId);
    const { projectRef } = await this.assertProjectAccess(projectId, userId, isGlobalAdmin, true);
    const normalizedGroups = input.criteriaGroups.map((group) => ({
      ...group,
      inclusionCriteria: (group.inclusionCriteria || []).map(normalizeRule).filter(Boolean),
      exclusionCriteria: (group.exclusionCriteria || []).map(normalizeRule).filter(Boolean),
    }));
    const flattened = flattenCriteriaGroups(normalizedGroups);
    if (flattened.inclusionCriteria.length === 0 && flattened.exclusionCriteria.length === 0) {
      throw new BadRequestError('At least one inclusion or exclusion criterion is required', 'EMPTY_CRITERIA');
    }

    const now = new Date().toISOString();
    await this.protocolService.updateProtocol(projectId, {
      inclusionCriteria: flattened.inclusionCriteria,
      exclusionCriteria: flattened.exclusionCriteria,
    });

    const collection = projectRef.collection(COLLECTION);
    const existing = await collection.get();
    await Promise.all(existing.docs
      .filter((doc) => (doc.data() as Partial<CriteriaGroupDocument>).studySelectionProcessId === processId)
      .map((doc) => doc.ref.delete()));
    const documents = normalizedGroups
      .map((group, index) => toGroup(processId, index, group, input.rawJson || '{}', now))
      .filter((group) => group.inclusionCriteria.length > 0 || group.exclusionCriteria.length > 0);
    await Promise.all(documents.map((document) => collection.doc(document.criteriaId).set(document)));

    return {
      savedGroups: documents.length,
      inclusionCount: flattened.inclusionCriteria.length,
      exclusionCount: flattened.exclusionCriteria.length,
    };
  }

  private groupsFromProtocol(processId: string, protocol: ProtocolData): SelectionCriteriaGroup[] {
    const criteriaId = 'criteria-protocol';
    return [{
      criteriaId,
      studySelectionProcessId: processId,
      description: 'Protocol eligibility criteria',
      inclusionCriteria: protocol.inclusionCriteria.map((criterion, index) => ({
        inclusionId: criterion.id || `${criteriaId}-inclusion-${index + 1}`,
        criteriaId,
        rule: criterion.description,
      })),
      exclusionCriteria: protocol.exclusionCriteria.map((criterion, index) => ({
        exclusionId: criterion.id || `${criteriaId}-exclusion-${index + 1}`,
        criteriaId,
        rule: criterion.description,
      })),
      updatedAt: protocol.updatedAt,
    }];
  }
}
