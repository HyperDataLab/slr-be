import type { DocumentReference, WriteBatch } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  extractionTemplateVersionRef,
  readExtractionAssignment,
  readExtractionTemplate,
} from '../data-extraction/extraction.persistence.js';
import { extractionData } from '../data-extraction/extraction.workflow.shared.js';
import { hydratePaper } from '../papers/paper-assets.js';
import { A3AiGenerator } from './slr-artifacts.a3.ai.js';
import { validateA3 } from './slr-artifacts.a3.validation.js';
import { buildArtifactCorpus, readStoredCorpus, type CorpusPaperSource, type CorpusSourceData } from './slr-artifacts.corpus.js';
import { generateArtifactBundle, type A3Generator } from './slr-artifacts.generate.js';
import type { PreviousRunSummary, TraceabilitySource } from './slr-artifacts.traceability.js';
import {
  SLR_ARTIFACT_TYPES,
  SLR_GENERATOR_VERSION,
  type ArtifactGenerationOptions,
  type ArtifactReviewStatus,
  type ArtifactValidationStatus,
  type FieldRole,
  type SlrArtifact,
  type SlrArtifactCorpus,
  type SlrArtifactType,
  type ValidationReport,
} from './slr-artifacts.types.js';
import { contentHash, isRecord, jsonSafe, text } from './slr-artifacts.utils.js';

type Data = Record<string, unknown>;
export type StoredPayloadKey = SlrArtifactType | 'corpus';

const RUNS = 'slrArtifactRuns';
const PAYLOADS = 'payloads';
const CHUNKS = 'chunks';
/** Characters per stored chunk: at most 4 bytes each keeps a chunk well below Firestore's 1 MiB document limit. */
const CHUNK_CHARS = 200_000;
/** Approximate bytes per write batch, below Firestore's 10 MiB request limit. */
const BATCH_BYTES = 6_000_000;
const BATCH_WRITES = 400;

export interface RunArtifactSummary {
  artifact_type: SlrArtifactType;
  artifact_id: string;
  content_hash: string;
  review_status: ArtifactReviewStatus;
  validation_status: ArtifactValidationStatus;
}

export interface ArtifactReview {
  artifact_type: SlrArtifactType;
  decision: 'APPROVED' | 'REJECTED';
  note: string | null;
  reviewer_id: string;
  at: string;
}

export interface SlrArtifactRun {
  run_id: string;
  project_id: string;
  generated_at: string;
  generated_by: string | null;
  corpus_hash: string;
  corpus_version: string;
  generator_version: string;
  options: ArtifactGenerationOptions;
  artifacts: RunArtifactSummary[];
  a3: { mode: ArtifactGenerationOptions['a3Mode']; validation_status: ArtifactValidationStatus; error_count: number; warning_count: number };
  reviews: ArtifactReview[];
}

/** Collects writes and commits them in batches that stay below Firestore's request limits. */
class BatchWriter {
  private batch: WriteBatch = db.batch();
  private writes = 0;
  private bytes = 0;

  async set(ref: DocumentReference, data: Data, size: number): Promise<void> {
    if (this.writes && (this.writes >= BATCH_WRITES || this.bytes + size > BATCH_BYTES)) await this.flush();
    this.batch.set(ref, data);
    this.writes += 1;
    this.bytes += size;
  }

  async flush(): Promise<void> {
    if (!this.writes) return;
    await this.batch.commit();
    this.batch = db.batch();
    this.writes = 0;
    this.bytes = 0;
  }
}

function newRunId(generatedAt: string): string {
  const stamp = generatedAt.replace(/[-:.TZ]/g, '').slice(0, 14);
  return `run-${stamp}-${db.collection(RUNS).doc().id.slice(0, 6).toLowerCase()}`;
}

export class SlrArtifactsService {
  constructor(private readonly a3Generator: A3Generator = new A3AiGenerator()) {}

  private projectRef(projectId: string) {
    return db.collection('projects').doc(projectId);
  }

  private async loadPaper(projectId: string, paperId: string, rawPaper: Data): Promise<CorpusPaperSource> {
    const projectRef = this.projectRef(projectId);
    const paperRef = projectRef.collection('papers').doc(paperId);
    const [paper, assignmentSnapshot, consensusSnapshot, qualitySnapshot] = await Promise.all([
      hydratePaper(rawPaper),
      projectRef.collection('extractionAssignments').doc(paperId).get(),
      paperRef.collection('extractionRecords').doc('consensus').get(),
      paperRef.collection('qualityAssessments').get(),
    ]);
    const assignment = assignmentSnapshot.exists ? readExtractionAssignment(projectId, paperId, assignmentSnapshot.data()) : null;
    const consensus = consensusSnapshot.exists ? extractionData(consensusSnapshot.data()) : null;
    // The consensus names the template version it was built with; the assignment is the fallback.
    const templateId = text(consensus?.templateId) ?? assignment?.templateId ?? null;
    const templateVersion = typeof consensus?.templateVersion === 'number' ? consensus.templateVersion : assignment?.templateVersion ?? null;
    let template: CorpusPaperSource['template'] = null;
    if (templateId && templateVersion !== null) {
      const templateSnapshot = await extractionTemplateVersionRef(
        projectRef.collection('extractionTemplates').doc(templateId), templateVersion,
      ).get();
      if (templateSnapshot.exists) template = readExtractionTemplate(projectId, templateId, templateSnapshot.data());
    }
    const reviewerIds = assignment?.reviewerIds ?? [];
    const reviewerSnapshots = await Promise.all(reviewerIds.map((reviewerId) => paperRef.collection('extractionRecords').doc(reviewerId).get()));
    return {
      paperId,
      paper: extractionData(paper),
      template,
      consensus,
      reviewerRecords: reviewerSnapshots.filter((snapshot) => snapshot.exists).map((snapshot) => extractionData(snapshot.data())),
      qualityAssessments: qualitySnapshot.docs.map((document) => ({ id: document.id, ...extractionData(document.data()) })),
    };
  }

  async loadCorpusSource(projectId: string): Promise<CorpusSourceData> {
    const projectRef = this.projectRef(projectId);
    const [projectSnapshot, protocolSnapshot, paperSnapshot, themeSnapshot, strategySnapshot] = await Promise.all([
      projectRef.get(),
      projectRef.collection('protocol').doc('main').get(),
      projectRef.collection('papers').where('status', '==', 'INCLUDED').get(),
      projectRef.collection('synthesisThemes').get(),
      projectRef.collection('qualityTemplates').get(),
    ]);
    if (!projectSnapshot.exists) throw new NotFoundError('Project not found');
    return {
      projectId,
      project: extractionData(projectSnapshot.data()),
      protocol: protocolSnapshot.exists ? extractionData(protocolSnapshot.data()) : null,
      // Match SynthesisSourceDataService: an included paper explicitly marked as a duplicate is not a
      // citable study in synthesis, even if a stale status field still says INCLUDED.
      papers: await Promise.all(paperSnapshot.docs
        .filter((document) => document.data().isDuplicate !== true)
        .map((document) => this.loadPaper(projectId, document.id, extractionData(document.data())))),
      // Synthesis stores theme evidence in a subcollection, one document per cited extracted value.
      themes: await Promise.all(themeSnapshot.docs.map(async (document) => {
        const evidence = await projectRef.collection('synthesisThemes').doc(document.id).collection('evidence').get();
        return {
          id: document.id,
          data: extractionData(document.data()),
          evidence: evidence.docs.map((item) => ({ id: item.id, data: extractionData(item.data()) })),
        };
      })),
      qualityStrategies: strategySnapshot.docs.map((document) => ({ id: document.id, data: extractionData(document.data()) })),
    };
  }

  async buildCorpus(projectId: string, fieldRoles?: Record<string, FieldRole | null>): Promise<SlrArtifactCorpus> {
    return buildArtifactCorpus(await this.loadCorpusSource(projectId), { fieldRoles, builtAt: new Date().toISOString() });
  }

  private async loadTraceability(projectId: string, corpus: SlrArtifactCorpus, protocol: Data | null, generatedBy: string): Promise<TraceabilitySource> {
    const projectRef = this.projectRef(projectId);
    const [sources, criteria, reports, runs] = await Promise.all([
      projectRef.collection('searchSources').get(),
      projectRef.collection('selectionCriteria').get(),
      projectRef.collection('prismaReports').get(),
      this.listRuns(projectId),
    ]);
    const auditLogs = await Promise.all(corpus.studies.map(async (study) => {
      const snapshot = await projectRef.collection('papers').doc(study.study_id).collection('extractionAuditLogs').get();
      return snapshot.docs.map((document) => ({ paperId: study.study_id, data: extractionData(document.data()) }));
    }));
    const latestReport = reports.docs
      .map((document) => ({ id: document.id, data: extractionData(document.data()) }))
      .sort((left, right) => String(right.data.generatedAt ?? '').localeCompare(String(left.data.generatedAt ?? '')))[0] ?? null;
    const previousRuns: PreviousRunSummary[] = runs.map((run) => ({
      run_id: run.run_id,
      generated_at: run.generated_at,
      generated_by: run.generated_by,
      corpus_hash: run.corpus_hash,
      artifact_ids: run.artifacts.map((artifact) => artifact.artifact_id),
      reviews: run.reviews,
    }));
    return {
      protocol,
      searchSources: sources.docs.map((document) => ({ id: document.id, data: extractionData(document.data()) })),
      selectionCriteria: criteria.docs.map((document) => ({ id: document.id, data: extractionData(document.data()) })),
      prismaReport: latestReport,
      auditLogs: auditLogs.flat(),
      previousRuns,
      generatedBy,
    };
  }

  /** Rejects options that name things the corpus does not have, instead of silently ignoring them. */
  private checkOptions(corpus: SlrArtifactCorpus, options: ArtifactGenerationOptions): void {
    const fieldIds = new Set(corpus.field_roles.map((binding) => binding.field_id));
    const unknownFields = [
      ...Object.keys(options.fieldRoles ?? {}),
      ...[options.gapMap?.rows, options.gapMap?.columns].flatMap((ref) => (ref && 'field_id' in ref ? [ref.field_id] : [])),
    ].filter((fieldId) => !fieldIds.has(fieldId));
    if (unknownFields.length) {
      throw new BadRequestError(`Unknown extraction field(s): ${[...new Set(unknownFields)].join(', ')}`, 'UNKNOWN_FIELD');
    }
    if (options.researchQuestionId && !corpus.research_questions.some((question) => question.rq_id === options.researchQuestionId)) {
      throw new BadRequestError(`Unknown research question ${options.researchQuestionId}`, 'UNKNOWN_RESEARCH_QUESTION');
    }
  }

  private async writePayload(writer: BatchWriter, runRef: DocumentReference, key: StoredPayloadKey, payload: unknown): Promise<void> {
    const json = JSON.stringify(payload);
    const payloadRef = runRef.collection(PAYLOADS).doc(key);
    const chunkCount = Math.max(1, Math.ceil(json.length / CHUNK_CHARS));
    for (let index = 0; index < chunkCount; index += 1) {
      const data = json.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS);
      await writer.set(payloadRef.collection(CHUNKS).doc(String(index).padStart(4, '0')), { index, data }, data.length * 4);
    }
    await writer.set(payloadRef, { key, content_hash: contentHash(payload), chunk_count: chunkCount, length: json.length }, 200);
  }

  /** Builds the corpus, generates A1-A10 and stores them as one run. The run record is written last. */
  async generateRun(projectId: string, userId: string, options: ArtifactGenerationOptions) {
    const source = await this.loadCorpusSource(projectId);
    const generatedAt = new Date().toISOString();
    const corpus = buildArtifactCorpus(source, { fieldRoles: options.fieldRoles, builtAt: generatedAt });
    this.checkOptions(corpus, options);
    const runId = newRunId(generatedAt);
    const traceability = await this.loadTraceability(projectId, corpus, source.protocol, userId);
    const bundle = await generateArtifactBundle({
      corpus, runId, generatedAt, options, traceability, a3Generator: this.a3Generator,
    });

    const runRef = this.projectRef(projectId).collection(RUNS).doc(runId);
    const writer = new BatchWriter();
    await this.writePayload(writer, runRef, 'corpus', corpus);
    for (const type of SLR_ARTIFACT_TYPES) await this.writePayload(writer, runRef, type, bundle.artifacts[type]);
    await writer.flush();

    const a3Validation = bundle.artifacts.A3.metadata?.validation;
    const run: SlrArtifactRun = {
      run_id: runId,
      project_id: projectId,
      generated_at: generatedAt,
      generated_by: userId,
      corpus_hash: corpus.corpus_hash,
      corpus_version: corpus.corpus_version,
      generator_version: SLR_GENERATOR_VERSION,
      options,
      artifacts: SLR_ARTIFACT_TYPES.map((type) => {
        const artifact = bundle.artifacts[type] as SlrArtifact;
        return {
          artifact_type: type,
          artifact_id: artifact.artifact_id,
          content_hash: contentHash(artifact),
          review_status: artifact.metadata?.review_status ?? 'unreviewed',
          validation_status: artifact.metadata?.validation_status ?? 'not_applicable',
        };
      }),
      a3: {
        mode: options.a3Mode,
        validation_status: a3Validation?.status ?? 'invalid',
        error_count: a3Validation?.error_count ?? 0,
        warning_count: a3Validation?.warning_count ?? 0,
      },
      reviews: [],
    };
    await runRef.set(jsonSafe(run) as Data);
    return { run, artifacts: bundle.artifacts };
  }

  private readRun(data: unknown): SlrArtifactRun | null {
    if (!isRecord(data) || typeof data.run_id !== 'string' || !Array.isArray(data.artifacts)) return null;
    return { ...(data as unknown as SlrArtifactRun), reviews: Array.isArray(data.reviews) ? data.reviews as ArtifactReview[] : [] };
  }

  async listRuns(projectId: string): Promise<SlrArtifactRun[]> {
    const snapshot = await this.projectRef(projectId).collection(RUNS).get();
    return snapshot.docs.flatMap((document) => this.readRun(document.data()) ?? [])
      .sort((left, right) => right.generated_at.localeCompare(left.generated_at));
  }

  async getRun(projectId: string, runId: string): Promise<SlrArtifactRun> {
    const snapshot = await this.projectRef(projectId).collection(RUNS).doc(runId).get();
    const run = snapshot.exists ? this.readRun(snapshot.data()) : null;
    if (!run) throw new NotFoundError('Artifact run not found', 'ARTIFACT_RUN_NOT_FOUND');
    return run;
  }

  private async readPayload(projectId: string, runId: string, key: StoredPayloadKey): Promise<unknown> {
    const payloadRef = this.projectRef(projectId).collection(RUNS).doc(runId).collection(PAYLOADS).doc(key);
    const [header, chunks] = await Promise.all([payloadRef.get(), payloadRef.collection(CHUNKS).get()]);
    if (!header.exists) throw new NotFoundError('Artifact not found', 'ARTIFACT_NOT_FOUND');
    const expected = Number(header.data()?.chunk_count);
    const parts = chunks.docs.map((document) => extractionData(document.data()))
      .sort((left, right) => Number(left.index) - Number(right.index));
    if (parts.length !== expected) {
      throw new ConflictError('Stored artifact is incomplete', 'ARTIFACT_INCOMPLETE');
    }
    const payload = JSON.parse(parts.map((part) => String(part.data ?? '')).join('')) as unknown;
    if (contentHash(payload) !== header.data()?.content_hash) {
      throw new ConflictError('Stored artifact does not match its content hash', 'ARTIFACT_HASH_MISMATCH');
    }
    return payload;
  }

  /**
   * Returns a stored artifact exactly as generated, with the run's current review state shown in its
   * metadata. The content hash covers the generated artifact; reviews are kept in the run record.
   */
  async getArtifact(projectId: string, runId: string, key: StoredPayloadKey): Promise<unknown> {
    const run = await this.getRun(projectId, runId);
    const payload = await this.readPayload(projectId, runId, key);
    if (key === 'corpus' || !isRecord(payload) || !isRecord(payload.metadata)) return payload;
    const summary = run.artifacts.find((artifact) => artifact.artifact_type === key);
    return {
      ...payload,
      metadata: {
        ...payload.metadata,
        review_status: summary?.review_status ?? payload.metadata.review_status,
        reviews: run.reviews.filter((review) => review.artifact_type === key),
      },
    };
  }

  async reviewArtifact(
    projectId: string,
    runId: string,
    type: SlrArtifactType,
    reviewerId: string,
    input: { decision: 'APPROVED' | 'REJECTED'; note?: string },
  ): Promise<SlrArtifactRun> {
    const runRef = this.projectRef(projectId).collection(RUNS).doc(runId);
    return db.runTransaction(async (transaction) => {
      const run = this.readRun((await transaction.get(runRef)).data());
      if (!run) throw new NotFoundError('Artifact run not found', 'ARTIFACT_RUN_NOT_FOUND');
      const summary = run.artifacts.find((artifact) => artifact.artifact_type === type);
      if (!summary) throw new NotFoundError('Artifact not found', 'ARTIFACT_NOT_FOUND');
      if (input.decision === 'APPROVED' && summary.validation_status === 'invalid') {
        throw new ConflictError('An artifact that failed validation cannot be approved', 'ARTIFACT_INVALID');
      }
      const review: ArtifactReview = {
        artifact_type: type,
        decision: input.decision,
        note: input.note?.trim() || null,
        reviewer_id: reviewerId,
        at: new Date().toISOString(),
      };
      const updated: SlrArtifactRun = {
        ...run,
        artifacts: run.artifacts.map((artifact) => (artifact.artifact_type === type
          ? { ...artifact, review_status: input.decision === 'APPROVED' ? 'approved' : 'rejected' }
          : artifact)),
        reviews: [...run.reviews, review],
      };
      transaction.update(runRef, { artifacts: updated.artifacts, reviews: updated.reviews });
      return updated;
    });
  }

  /** Validates a researcher-edited or external A3 graph against a stored run's corpus, or the live corpus. */
  async validateA3Graph(projectId: string, graph: unknown, runId?: string): Promise<ValidationReport> {
    // Snapshots of earlier corpus versions stay readable, so runs stored before v2 can still be validated.
    const corpus = runId
      ? readStoredCorpus(await this.readPayload(projectId, runId, 'corpus'))
      : await this.buildCorpus(projectId);
    return validateA3(graph, corpus);
  }
}
