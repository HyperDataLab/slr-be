import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { AppError, BadRequestError } from '../../shared/errors/app-error.js';
import { AIService } from '../ai/ai.service.js';

export interface ScreeningCriteriaGroupInput {
  description: string;
  inclusionCriteria: string[];
  exclusionCriteria: string[];
}

export interface ScreeningCriteriaGroup {
  criteriaId: string;
  studySelectionProcessId: string;
  description: string;
  inclusionCriteria: Array<{ inclusionId: string; criteriaId: string; rule: string }>;
  exclusionCriteria: Array<{ exclusionId: string; criteriaId: string; rule: string }>;
}

export interface SaveScreeningCriteriaPayload {
  rawJson?: string;
  criteriaGroups: ScreeningCriteriaGroupInput[];
}

const criteriaDoc = (projectId: string) =>
  db.collection('projects').doc(projectId).collection('screeningCriteria').doc('current');

const toStoredGroups = (projectId: string, groups: ScreeningCriteriaGroupInput[]): ScreeningCriteriaGroup[] =>
  groups.map((group, groupIndex) => {
    const criteriaId = `criteria_${projectId}_${groupIndex + 1}`;
    return {
      criteriaId,
      studySelectionProcessId: `sp_${projectId}`,
      description: group.description.trim(),
      inclusionCriteria: group.inclusionCriteria
        .map((rule, index) => rule.trim())
        .filter(Boolean)
        .map((rule, index) => ({
          inclusionId: `${criteriaId}_include_${index + 1}`,
          criteriaId,
          rule,
        })),
      exclusionCriteria: group.exclusionCriteria
        .map((rule) => rule.trim())
        .filter(Boolean)
        .map((rule, index) => ({
          exclusionId: `${criteriaId}_exclude_${index + 1}`,
          criteriaId,
          rule,
        })),
    };
  });

export class ScreeningCriteriaService {
  private aiService = new AIService();

  async list(projectId: string): Promise<ScreeningCriteriaGroup[]> {
    const snapshot = await criteriaDoc(projectId).get();
    return (snapshot.data()?.criteriaGroups || []) as ScreeningCriteriaGroup[];
  }

  async save(projectId: string, payload: SaveScreeningCriteriaPayload) {
    if (!Array.isArray(payload.criteriaGroups) || payload.criteriaGroups.length === 0) {
      throw new BadRequestError('At least one criteria group is required');
    }

    const criteriaGroups = toStoredGroups(projectId, payload.criteriaGroups);
    await criteriaDoc(projectId).set({
      projectId,
      studySelectionProcessId: `sp_${projectId}`,
      rawJson: payload.rawJson || null,
      criteriaGroups,
      updatedAt: new Date().toISOString(),
    }, { merge: true });

    return criteriaGroups;
  }

  async generateAi(projectId: string) {
    if (!env.AI_API_KEY || env.AI_PROVIDER !== 'gemini') {
      throw new AppError(
        'AI selection-criteria suggestions are unavailable until a supported AI provider is configured',
        501,
        'AI_SELECTION_CRITERIA_UNAVAILABLE',
      );
    }

    const [projectSnapshot, protocolSnapshot, setupSnapshot] = await Promise.all([
      db.collection('projects').doc(projectId).get(),
      db.collection('projects').doc(projectId).collection('protocol').doc('main').get(),
      db.collection('projects').doc(projectId).collection('aiSetup').doc('details').get(),
    ]);
    const project = projectSnapshot.data() || {};
    const protocol = protocolSnapshot.data() || {};
    const setup = setupSnapshot.data() || {};
    const picoc = setup.picoc || protocol.pico || {};
    const researchQuestions = setup.researchQuestions || protocol.researchQuestions || [];

    const criteriaGroups = await this.aiService.generateSelectionCriteria({
      topic: setup.researchTopic || project.title || project.name || '',
      objectives: setup.researchObjective || project.description || '',
      domain: setup.domain || project.domain || '',
      picoc,
      researchQuestions,
    });

    return {
      rawJson: JSON.stringify({ criteriaGroups }),
      criteriaGroups,
    };
  }
}
