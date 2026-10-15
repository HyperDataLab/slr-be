import type { DocumentData, DocumentReference, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { buildEvidenceId, buildFindingId, buildThemeId, toProcessId } from './synthesis-ids.js';
import { loadEditableProject, loadRunningProject, projectRefOf, SynthesisPhaseService } from './synthesis-phase.service.js';
import { SynthesisSourceDataService, type SourceDataEntry } from './synthesis-source-data.service.js';
import type {
  FindingStatus,
  ResearchQuestionFinding,
  SourceDataGroup,
  SynthesisStrategy,
  SynthesisTheme,
  SynthesisType,
  SynthesisWorkspace,
  ThemeEvidence,
} from './synthesis.types.js';

const THEMES = 'synthesisThemes';
const EVIDENCE = 'evidence';
const FINDINGS = 'synthesisFindings';
const STRATEGIES = 'synthesisStrategies';

export interface ThemeInput {
  name: string;
  description?: string | null;
  colorCode?: string | null;
  researchQuestionId?: string | null;
}

export interface StrategyInput {
  synthesisStrategyId?: string | null;
  synthesisType: SynthesisType;
  description: string;
  targetResearchQuestionIds: string[];
  dataGroupingPlan?: string | null;
  sensitivityAnalysisPlan?: string | null;
}

interface ResearchQuestion {
  id: string;
  question: string;
}

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const byCreatedAt = (a: { createdAt: string }, b: { createdAt: string }): number => a.createdAt.localeCompare(b.createdAt);

/**
 * Themes, evidence, findings and strategies of the Synthesis phase. A theme groups evidence; evidence is
 * a citation of one extracted value (see `SynthesisSourceDataService`) and is read back from the live
 * extraction, so a theme never shows a value that no longer matches the paper's consensus.
 */
export class SynthesisService {
  private phase = new SynthesisPhaseService();
  private sources = new SynthesisSourceDataService();

  private themesRef(projectId: string) {
    return projectRefOf(projectId).collection(THEMES);
  }

  private async researchQuestions(projectId: string): Promise<ResearchQuestion[]> {
    const protocol = await projectRefOf(projectId).collection('protocol').doc('main').get();
    const questions: unknown = protocol.data()?.researchQuestions;
    if (!Array.isArray(questions)) return [];
    return questions
      .filter((item): item is DocumentData => typeof item === 'object' && item !== null && typeof item.id === 'string')
      .map((item) => ({ id: item.id as string, question: text(item.question) }));
  }

  private async requireResearchQuestion(projectId: string, researchQuestionId: string): Promise<ResearchQuestion> {
    const question = (await this.researchQuestions(projectId)).find((item) => item.id === researchQuestionId);
    if (!question) {
      throw new NotFoundError(`Research question ${researchQuestionId} is not part of the protocol`, 'SYNTHESIS_RQ_NOT_FOUND');
    }
    return question;
  }

  private async requireTheme(projectId: string, themeId: string): Promise<DocumentReference> {
    const themeRef = this.themesRef(projectId).doc(themeId);
    if (!(await themeRef.get()).exists) {
      throw new NotFoundError('Theme not found', 'SYNTHESIS_THEME_NOT_FOUND');
    }
    return themeRef;
  }

  // ---- Source data -----------------------------------------------------------------------------------

  async listSourceData(projectId: string): Promise<SourceDataGroup[]> {
    return (await this.sources.collect(projectId)).groups;
  }

  // ---- Workspace -------------------------------------------------------------------------------------

  async getWorkspace(projectId: string): Promise<SynthesisWorkspace> {
    const [process, source] = await Promise.all([this.phase.getProcess(projectId), this.sources.collect(projectId)]);
    const [themes, findings] = await Promise.all([
      this.listThemes(projectId, source.byId),
      this.listFindings(projectId),
    ]);
    return { process, totalExtractedPapers: source.paperCount, themes, findings };
  }

  // ---- Themes ----------------------------------------------------------------------------------------

  async listThemes(projectId: string, sourceById?: Map<string, SourceDataEntry>): Promise<SynthesisTheme[]> {
    const source = sourceById ?? (await this.sources.collect(projectId)).byId;
    const snapshot = await this.themesRef(projectId).get();
    const themes = await Promise.all(snapshot.docs.map(async (document) =>
      this.toTheme(projectId, document, await this.loadEvidence(projectId, document.ref, source))));
    return themes.sort(byCreatedAt);
  }

  async createTheme(projectId: string, actorId: string, input: ThemeInput): Promise<SynthesisTheme> {
    await loadRunningProject(projectRefOf(projectId), 'add themes');
    if (input.researchQuestionId) await this.requireResearchQuestion(projectId, input.researchQuestionId);

    const themeRef = this.themesRef(projectId).doc();
    const now = new Date().toISOString();
    const data = {
      projectId,
      name: input.name,
      description: input.description ?? null,
      colorCode: input.colorCode ?? null,
      researchQuestionId: input.researchQuestionId ?? null,
      createdById: actorId,
      createdAt: now,
      modifiedAt: now,
    };
    await themeRef.set(data);
    return this.toTheme(projectId, { id: themeRef.id, data: () => data }, []);
  }

  /** Fields left out of the input stay as they are; `null` clears an optional field. */
  async updateTheme(projectId: string, themeId: string, input: Partial<ThemeInput>): Promise<void> {
    await loadRunningProject(projectRefOf(projectId), 'edit themes');
    const themeRef = await this.requireTheme(projectId, themeId);
    if (input.researchQuestionId) await this.requireResearchQuestion(projectId, input.researchQuestionId);

    const changes = Object.fromEntries(
      (['name', 'description', 'colorCode', 'researchQuestionId'] as const)
        .filter((key) => input[key] !== undefined)
        .map((key) => [key, input[key]]),
    );
    await themeRef.update({ ...changes, modifiedAt: new Date().toISOString() });
  }

  async deleteTheme(projectId: string, themeId: string): Promise<void> {
    await loadRunningProject(projectRefOf(projectId), 'delete themes');
    const themeRef = await this.requireTheme(projectId, themeId);
    await db.recursiveDelete(themeRef);
  }

  // ---- Evidence --------------------------------------------------------------------------------------

  async addEvidence(
    projectId: string,
    themeId: string,
    actorId: string,
    input: { extractedDataValueId: string; notes?: string | null },
  ): Promise<ThemeEvidence> {
    await loadRunningProject(projectRefOf(projectId), 'add evidence');
    const themeRef = await this.requireTheme(projectId, themeId);

    const source = (await this.sources.collect(projectId)).byId.get(input.extractedDataValueId);
    if (!source) {
      throw new NotFoundError(
        'The cited value is not part of a completed extraction of an included paper',
        'SYNTHESIS_SOURCE_NOT_FOUND',
      );
    }
    const duplicate = await themeRef.collection(EVIDENCE).where('extractedDataValueId', '==', input.extractedDataValueId).limit(1).get();
    if (!duplicate.empty) {
      throw new ConflictError('This value is already cited by the theme', 'SYNTHESIS_EVIDENCE_EXISTS');
    }

    const evidenceRef = themeRef.collection(EVIDENCE).doc();
    const now = new Date().toISOString();
    const data = {
      extractedDataValueId: input.extractedDataValueId,
      notes: input.notes ?? null,
      source,
      createdById: actorId,
      createdAt: now,
      modifiedAt: now,
    };
    await evidenceRef.set(data);
    return this.toEvidence(projectId, themeId, { id: evidenceRef.id, data: () => data }, source);
  }

  async removeEvidence(projectId: string, themeId: string, evidenceId: string): Promise<void> {
    await loadRunningProject(projectRefOf(projectId), 'remove evidence');
    const evidenceRef = (await this.requireTheme(projectId, themeId)).collection(EVIDENCE).doc(evidenceId);
    if (!(await evidenceRef.get()).exists) {
      throw new NotFoundError('Evidence not found', 'SYNTHESIS_EVIDENCE_NOT_FOUND');
    }
    await evidenceRef.delete();
  }

  private async loadEvidence(
    projectId: string,
    themeRef: DocumentReference,
    sourceById: Map<string, SourceDataEntry>,
  ): Promise<ThemeEvidence[]> {
    const snapshot = await themeRef.collection(EVIDENCE).get();
    return snapshot.docs
      .map((document) => this.toEvidence(projectId, themeRef.id, document, sourceById.get(text(document.data().extractedDataValueId))))
      .sort(byCreatedAt);
  }

  /** The live value when the extraction still has it; otherwise what the theme cited when it was added. */
  private toEvidence(
    projectId: string,
    themeId: string,
    document: { id: string; data: () => DocumentData | undefined },
    live: SourceDataEntry | undefined,
  ): ThemeEvidence {
    const data = document.data() ?? {};
    const source = (live ?? data.source) as SourceDataEntry;
    return {
      id: buildEvidenceId(projectId, themeId, document.id),
      themeId: buildThemeId(projectId, themeId),
      extractedDataValueId: text(data.extractedDataValueId),
      paperId: source.paperId,
      paperTitle: source.paperTitle,
      fieldName: source.fieldName,
      stringValue: source.stringValue,
      numericValue: source.numericValue,
      booleanValue: source.booleanValue,
      optionId: source.optionId,
      displayValue: source.displayValue,
      qaScore: source.qaScore,
      isHighQuality: source.isHighQuality,
      notes: textOrNull(data.notes),
      createdById: text(data.createdById),
      createdAt: text(data.createdAt),
      modifiedAt: text(data.modifiedAt),
    };
  }

  private toTheme(
    projectId: string,
    document: { id: string; data: () => DocumentData | undefined },
    evidences: ThemeEvidence[],
  ): SynthesisTheme {
    const data = document.data() ?? {};
    return {
      id: buildThemeId(projectId, document.id),
      name: text(data.name, text(data.title)),
      description: textOrNull(data.description),
      colorCode: textOrNull(data.colorCode),
      researchQuestionId: textOrNull(data.researchQuestionId),
      createdById: text(data.createdById),
      createdAt: text(data.createdAt),
      modifiedAt: text(data.modifiedAt, text(data.updatedAt)),
      evidences,
    };
  }

  // ---- Findings: one answer per research question -----------------------------------------------------

  async listFindings(projectId: string): Promise<ResearchQuestionFinding[]> {
    const [snapshot, questions] = await Promise.all([
      projectRefOf(projectId).collection(FINDINGS).get(),
      this.researchQuestions(projectId),
    ]);
    const questionById = new Map(questions.map((question) => [question.id, question.question]));
    return snapshot.docs
      .map((document) => this.toFinding(projectId, document.id, document.data(), questionById.get(document.id) ?? ''))
      .sort(byCreatedAt);
  }

  async saveFinding(
    projectId: string,
    researchQuestionId: string,
    actorId: string,
    input: { answerText: string; status: FindingStatus },
  ): Promise<ResearchQuestionFinding> {
    await loadRunningProject(projectRefOf(projectId), 'save findings');
    const question = await this.requireResearchQuestion(projectId, researchQuestionId);

    const findingRef = projectRefOf(projectId).collection(FINDINGS).doc(researchQuestionId);
    const now = new Date().toISOString();
    const existing = (await findingRef.get()).data();
    const data = {
      projectId,
      researchQuestionId,
      answerText: input.answerText,
      status: input.status,
      authorId: actorId,
      createdAt: text(existing?.createdAt, now),
      modifiedAt: now,
    };
    await findingRef.set(data);
    return this.toFinding(projectId, researchQuestionId, data, question.question);
  }

  private toFinding(projectId: string, researchQuestionId: string, data: DocumentData, questionText: string): ResearchQuestionFinding {
    return {
      id: buildFindingId(projectId, researchQuestionId),
      researchQuestionId,
      questionText,
      answerText: text(data.answerText),
      status: data.status,
      authorId: text(data.authorId),
      createdAt: text(data.createdAt),
      modifiedAt: text(data.modifiedAt),
    };
  }

  // ---- Strategies ------------------------------------------------------------------------------------

  async listStrategies(projectId: string): Promise<SynthesisStrategy[]> {
    const snapshot = await projectRefOf(projectId).collection(STRATEGIES).get();
    return snapshot.docs.map((document) => this.toStrategy(projectId, document)).sort(byCreatedAt);
  }

  async upsertStrategy(projectId: string, input: StrategyInput): Promise<SynthesisStrategy> {
    await loadEditableProject(projectRefOf(projectId), 'edit the synthesis strategy');
    const questionIds = new Set((await this.researchQuestions(projectId)).map((question) => question.id));
    const unknown = input.targetResearchQuestionIds.filter((id) => !questionIds.has(id));
    if (unknown.length > 0) {
      throw new BadRequestError(`Unknown research question(s): ${unknown.join(', ')}`, 'SYNTHESIS_RQ_NOT_FOUND');
    }

    const strategies = projectRefOf(projectId).collection(STRATEGIES);
    const strategyRef = input.synthesisStrategyId ? strategies.doc(input.synthesisStrategyId) : strategies.doc();
    const existing = (await strategyRef.get()).data();
    if (input.synthesisStrategyId && !existing) {
      throw new NotFoundError('Synthesis strategy not found', 'SYNTHESIS_STRATEGY_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const data = {
      synthesisStrategyId: strategyRef.id,
      synthesisProcessId: toProcessId(projectId),
      synthesisType: input.synthesisType,
      description: input.description,
      targetResearchQuestionIds: input.targetResearchQuestionIds,
      dataGroupingPlan: input.dataGroupingPlan ?? null,
      sensitivityAnalysisPlan: input.sensitivityAnalysisPlan ?? null,
      createdAt: text(existing?.createdAt, now),
      updatedAt: now,
    };
    await strategyRef.set(data);
    return this.toStrategy(projectId, { id: strategyRef.id, data: () => data });
  }

  private toStrategy(projectId: string, document: { id: string; data: () => DocumentData | undefined } | QueryDocumentSnapshot): SynthesisStrategy {
    const data = document.data() ?? {};
    return {
      synthesisStrategyId: document.id,
      synthesisProcessId: toProcessId(projectId),
      synthesisType: data.synthesisType,
      description: text(data.description),
      targetResearchQuestionIds: Array.isArray(data.targetResearchQuestionIds) ? data.targetResearchQuestionIds : [],
      dataGroupingPlan: textOrNull(data.dataGroupingPlan),
      sensitivityAnalysisPlan: textOrNull(data.sensitivityAnalysisPlan),
      createdAt: text(data.createdAt),
      updatedAt: text(data.updatedAt),
    };
  }
}
