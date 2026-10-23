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
