import { db } from '../../config/firebase.js';
import { env } from '../../config/env.js';
import { AIService } from '../ai/ai.service.js';
import { AppError, BadRequestError } from '../../shared/errors/app-error.js';

export class AISetupService {
  private aiService = new AIService();

  async getSetupDetails(projectId: string) {
    const aiDoc = await db.collection('projects').doc(projectId).collection('aiSetup').doc('details').get();
    const projectDoc = await db.collection('projects').doc(projectId).get();
    const protocolDoc = await db.collection('projects').doc(projectId).collection('protocol').doc('main').get();

    const projectData = projectDoc.exists ? projectDoc.data() : {};
    const protocolData = protocolDoc.exists ? protocolDoc.data() : {};
    const saved = aiDoc.exists ? aiDoc.data() : null;

    const researchTopic = saved?.researchTopic ?? projectData?.title ?? projectData?.name ?? '';
    const researchObjective = saved?.researchObjective ?? projectData?.description ?? '';
    const domain = saved?.domain ?? projectData?.domain ?? '';
    const language = saved?.language ?? 'English';

    const picoc = saved?.picoc ?? {
      population: Array.isArray(protocolData?.pico?.population)
        ? protocolData.pico.population.join(', ')
        : (protocolData?.pico?.population || ''),
      intervention: Array.isArray(protocolData?.pico?.intervention)
        ? protocolData.pico.intervention.join(', ')
        : (protocolData?.pico?.intervention || ''),
      comparator: Array.isArray(protocolData?.pico?.comparison)
        ? protocolData.pico.comparison.join(', ')
        : (protocolData?.pico?.comparison || ''),
      outcome: Array.isArray(protocolData?.pico?.outcome)
        ? protocolData.pico.outcome.join(', ')
        : (protocolData?.pico?.outcome || ''),
      context: Array.isArray(protocolData?.pico?.context)
        ? protocolData.pico.context.join(', ')
        : (protocolData?.pico?.context || ''),
    };

    const researchQuestions = saved?.researchQuestions ?? (protocolData?.researchQuestions || []).map((rq: any, idx: number) => ({
      id: rq.id || rq.code || `rq_${idx + 1}`,
      questionText: rq.questionText || rq.question || '',
    }));

    return {
      researchTopic,
      researchObjective,
      domain,
      language,
      picoc,
      researchQuestions,
      isConfigured: Boolean(env.AI_API_KEY),
      provider: env.AI_PROVIDER,
      model: env.AI_MODEL,
      activeFeatures: env.AI_API_KEY
        ? ['ScreeningAssistance', 'DataExtraction', 'SummarySynthesis']
        : [],
    };
  }

  async updateSetup(projectId: string, payload: any) {
    const now = new Date().toISOString();
    const details = {
      researchTopic: payload.researchTopic || '',
      researchObjective: payload.researchObjective || '',
      domain: payload.domain || '',
      language: payload.language || 'English',
      picoc: {
        population: payload.picoc?.population || '',
        intervention: payload.picoc?.intervention || '',
        comparator: payload.picoc?.comparator || '',
        outcome: payload.picoc?.outcome || '',
        context: payload.picoc?.context || '',
      },
      researchQuestions: (payload.finalResearchQuestions || []).map((rq: any, idx: number) => ({
        id: rq.id || `rq_${idx + 1}`,
        questionText: rq.questionText,
      })),
      updatedAt: now,
    };

    const batch = db.batch();

    // 1. Save AI setup details
    const aiDocRef = db.collection('projects').doc(projectId).collection('aiSetup').doc('details');
    batch.set(aiDocRef, details, { merge: true });

    // 2. Sync project core fields (description and domain)
    const projectRef = db.collection('projects').doc(projectId);
    batch.update(projectRef, {
      description: payload.researchObjective || '',
      domain: payload.domain || '',
      updatedAt: now,
    });

    // 3. Sync protocol/main PICO and Research Questions
    const protocolRef = db.collection('projects').doc(projectId).collection('protocol').doc('main');
    const pico = {
      population: payload.picoc?.population ? [payload.picoc.population] : [],
      intervention: payload.picoc?.intervention ? [payload.picoc.intervention] : [],
      comparison: payload.picoc?.comparator ? [payload.picoc.comparator] : [],
      outcome: payload.picoc?.outcome ? [payload.picoc.outcome] : [],
      context: payload.picoc?.context ? [payload.picoc.context] : [],
    };
    const researchQuestions = (payload.finalResearchQuestions || []).map((rq: any, idx: number) => ({
      id: rq.id || `rq_${idx + 1}`,
      code: `RQ${idx + 1}`,
      question: rq.questionText,
      rationale: '',
    }));
    batch.set(protocolRef, { pico, researchQuestions, updatedAt: now }, { merge: true });

    await batch.commit();
    return details;
  }

  async analyzeTopic(payload: { topic: string; language?: string }) {
    return this.aiService.analyzeTopic(payload);
  }

  async generatePicoc(payload: { topic: string; objectives: string; domain: string; language?: string }) {
    return this.aiService.generatePicoc(payload);
  }

  async generateRqs(payload: { topic: string; objectives: string; domain: string; language?: string; picoc: any }) {
    return this.aiService.generateRqs(payload);
  }

  async suggestExtractionFields(payload: {
    sectionName: string;
    researchQuestion?: string;
    language?: string;
  }) {
    const sectionName = payload.sectionName?.trim();
    if (!sectionName) {
      throw new BadRequestError('sectionName is required');
    }

    if (!env.AI_API_KEY || env.AI_PROVIDER !== 'gemini') {
      throw new AppError(
        'AI extraction-field suggestions are unavailable until a supported AI provider is configured',
        501,
        'AI_EXTRACTION_SUGGESTIONS_UNAVAILABLE',
      );
    }

    return this.aiService.suggestExtractionFields({
      ...payload,
      sectionName,
    });
  }
}
