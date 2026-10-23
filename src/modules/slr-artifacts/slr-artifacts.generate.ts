import { buildDeterministicA3 } from './slr-artifacts.a3.builder.js';
import { buildA7, buildA9 } from './slr-artifacts.analysis.js';
import { createGenerationContext, type GenerationContext } from './slr-artifacts.context.js';
import { buildA1, buildA2, buildA4, buildA5, buildA6, buildA8 } from './slr-artifacts.generators.js';
import { buildA10, type TraceabilitySource } from './slr-artifacts.traceability.js';
import type { A3Artifact, ArtifactGenerationOptions, SlrArtifactBundle, SlrArtifactCorpus } from './slr-artifacts.types.js';
import { CorpusIndex } from './slr-artifacts.utils.js';

export interface A3Generator {
  generate(context: GenerationContext): Promise<A3Artifact>;
}

export interface GenerateBundleInput {
  corpus: SlrArtifactCorpus;
  runId: string;
  generatedAt: string;
  options: ArtifactGenerationOptions;
  traceability: TraceabilitySource;
  /** Required when `options.a3Mode` is `ai`. */
  a3Generator?: A3Generator;
}

/**
 * Generates A1-A10 from one corpus. Artifacts that build on others are generated after them
 * (A7 uses A3 and A4, A9 uses A1, A4, A7 and A8, A10 lists all), so every fact appears once and is
 * referenced by id everywhere else.
 */
export async function generateArtifactBundle(input: GenerateBundleInput): Promise<SlrArtifactBundle> {
  const context = createGenerationContext(new CorpusIndex(input.corpus), input.runId, input.generatedAt, input.options);
  if (input.options.a3Mode === 'ai' && !input.a3Generator) {
    throw new Error('An A3 generator is required for AI mode');
  }
  const a3 = input.options.a3Mode === 'ai' ? await input.a3Generator!.generate(context) : buildDeterministicA3(context);
  const a1 = buildA1(context);
  const a2 = buildA2(context);
  const a4 = buildA4(context);
  const a5 = buildA5(context);
  const a6 = buildA6(context);
  const a8 = buildA8(context);
  const a7 = buildA7(context, { a3, a4 });
  const a9 = buildA9(context, { a1, a4, a7, a8 });
  const a10 = buildA10(context, { artifacts: [a1, a2, a3, a4, a5, a6, a7, a8, a9], source: input.traceability });
  return {
    run_id: input.runId,
    corpus: input.corpus,
    artifacts: { A1: a1, A2: a2, A3: a3, A4: a4, A5: a5, A6: a6, A7: a7, A8: a8, A9: a9, A10: a10 },
  };
}
