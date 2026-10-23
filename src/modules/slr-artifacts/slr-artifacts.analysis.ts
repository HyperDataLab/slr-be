import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import type {
  A1Artifact,
  A3Artifact,
  A3InformationNode,
  A4Artifact,
  A7Artifact,
  A7Entry,
  A8Artifact,
  A9Artifact,
  A9Item,
  ComparabilityValue,
} from './slr-artifacts.types.js';
import { COMPARABILITY_ROLES, compareStudyGroups, normalizeLabel, unique, uniqueSorted } from './slr-artifacts.utils.js';

type Comparability = NonNullable<A7Entry['comparability']>;

export { buildA7 } from './slr-artifacts.a7.builder.js';

export { buildA9 } from './slr-artifacts.a9.builder.js';
