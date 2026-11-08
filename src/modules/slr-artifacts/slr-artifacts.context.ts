import {
  SLR_ARTIFACT_SCHEMA_VERSION,
  SLR_ARTIFACT_TITLES,
  SLR_ARTIFACT_TYPES,
  SLR_GENERATOR_VERSION,
  type ArtifactBase,
  type ArtifactGenerationOptions,
  type ArtifactMetadata,
  type SlrArtifactType,
} from './slr-artifacts.types.js';
import { CorpusIndex, artifactId } from './slr-artifacts.utils.js';

/** Everything a generator needs: one corpus, one run, one set of options. */
export interface GenerationContext {
  runId: string;
  generatedAt: string;
  options: ArtifactGenerationOptions;
  index: CorpusIndex;
  /** Artifact ids of this run, known up front so artifacts can link to each other. */
  ids: Record<SlrArtifactType, string>;
}

export function createGenerationContext(
  index: CorpusIndex,
  runId: string,
  generatedAt: string,
  options: ArtifactGenerationOptions,
): GenerationContext {
  const ids = Object.fromEntries(SLR_ARTIFACT_TYPES.map((type) => [type, artifactId(runId, type)])) as Record<SlrArtifactType, string>;
  return { runId, generatedAt, options, index, ids };
}

export interface MetadataInit {
  name: string;
  limitations: string[];
  related: SlrArtifactType[];
  kind?: ArtifactMetadata['generator']['kind'];
  provider?: string;
  model?: string;
  postProcessing?: string[];
  reviewStatus?: ArtifactMetadata['review_status'];
  validationStatus?: ArtifactMetadata['validation_status'];
}

export function artifactMetadata(context: GenerationContext, init: MetadataInit): ArtifactMetadata {
  const { corpus } = context.index;
  return {
    project_id: corpus.project_id,
    run_id: context.runId,
    generated_at: context.generatedAt,
    corpus: { corpus_version: corpus.corpus_version, corpus_hash: corpus.corpus_hash },
    generator: {
      kind: init.kind ?? 'deterministic',
      name: init.name,
      version: SLR_GENERATOR_VERSION,
      ...(init.provider ? { provider: init.provider } : {}),
      ...(init.model ? { model: init.model } : {}),
      ...(init.postProcessing ? { post_processing: init.postProcessing } : {}),
    },
    review_status: init.reviewStatus ?? 'unreviewed',
    validation_status: init.validationStatus ?? 'not_applicable',
    limitations: init.limitations,
    related_artifacts: init.related.map((type) => context.ids[type]),
  };
}

export function artifactBase<T extends SlrArtifactType>(
  context: GenerationContext,
  type: T,
  init: MetadataInit,
): ArtifactBase<T> {
  return {
    artifact_id: context.ids[type],
    artifact_type: type,
    schema_version: SLR_ARTIFACT_SCHEMA_VERSION,
    title: SLR_ARTIFACT_TITLES[type],
    metadata: artifactMetadata(context, init),
  };
}

/** The research question an artifact is scoped to: the requested one, or the only one the protocol has. */
export function scopedResearchQuestion(context: GenerationContext): string | undefined {
  const questions = context.index.corpus.research_questions;
  const requested = context.options.researchQuestionId;
  if (requested) return questions.find((question) => question.rq_id === requested)?.question;
  return questions.length === 1 ? questions[0].question : undefined;
}

/** A3 is project-wide by default, but an explicit RQ scopes both themes and their cited studies. */
export function scopedA3Claims(context: GenerationContext) {
  const requested = context.options.researchQuestionId;
  return requested
    ? context.index.corpus.claims.filter((claim) => claim.research_question_id === requested)
    : context.index.corpus.claims;
}

export function scopedA3Studies(context: GenerationContext) {
  const studies = context.index.synthesizedStudies();
  if (!context.options.researchQuestionId) return studies;
  const citedStudyIds = new Set(scopedA3Claims(context).flatMap((claim) => context.index.supportingStudyIds(claim)));
  return studies.filter((study) => citedStudyIds.has(study.study_id));
}

export function scopedA3SupportingItems(context: GenerationContext, claim: Parameters<GenerationContext['index']['supportingItems']>[0]) {
  const items = context.index.supportingItems(claim);
  if (!context.options.researchQuestionId) return items;
  const studyIds = new Set(scopedA3Studies(context).map((study) => study.study_id));
  return items.filter((item) => item.study_id !== null && studyIds.has(item.study_id));
}

/** Apply the same RQ boundary to A3 provenance validation as to its prompt and deterministic graph. */
export function a3ValidationIndex(context: GenerationContext): CorpusIndex {
  if (!context.options.researchQuestionId) return context.index;
  const studies = scopedA3Studies(context);
  const studyIds = new Set(studies.map((study) => study.study_id));
  const corpus = context.index.corpus;
  return new CorpusIndex({
    ...corpus,
    studies,
    findings: corpus.findings.filter((finding) => studyIds.has(finding.study_id)),
    evidence: corpus.evidence.filter((evidence) => studyIds.has(evidence.study_id)),
    documents: corpus.documents.filter((document) => studyIds.has(document.study_id)),
    claims: scopedA3Claims(context),
  });
}
