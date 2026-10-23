import { LabelGroups } from './slr-artifacts.grouping.js';
import { artifactBase, type GenerationContext } from './slr-artifacts.context.js';
import { resolveDimension, selectFieldDimensions, type ResolvedDimension } from './slr-artifacts.dimensions.js';
import type {
  A1Artifact,
  A1Row,
  A2Artifact,
  A2Dimension,
  A2Distribution,
  A2TaxonomyNode,
  A4Artifact,
  A4CertaintyEntry,
  A4StudyAssessment,
  A5Artifact,
  A5Group,
  A5Row,
  A6Artifact,
  A6Edge,
  A6Node,
  A6Row,
  A8Artifact,
  A8Axis,
  A8Cell,
  CorpusStudy,
  DimensionRef,
  FieldRole,
} from './slr-artifacts.types.js';
import { citationOf, finiteNumber, normalizeLabel, toFindingRef, unique, uniqueSorted } from './slr-artifacts.utils.js';

export { buildA1 } from './slr-artifacts.a1.builder.js';

export { buildA2 } from './slr-artifacts.a2.builder.js';

export { buildA4 } from './slr-artifacts.a4.builder.js';

export { buildA5 } from './slr-artifacts.a5.builder.js';

export { buildA6 } from './slr-artifacts.a6.builder.js';

export { buildA8, roleLabels } from './slr-artifacts.a8.builder.js';
