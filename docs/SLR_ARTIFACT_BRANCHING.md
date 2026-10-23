# SLR artifact dependency and branch plan

## Current Git state

The complete A1–A10 backend implementation was introduced together in `f3d6025` on `thuy/feat/slr-artifacts-aif-task`. That branch was merged to `dev` by PR #91 (`725f812`). The branch remains the historical source reference.

The ten requested artifact branches do not exist in the audited repository. Creating them from current `dev` would give each branch all ten artifacts as inherited code. Creating them from the pre-implementation base would require extracting code from the shared `slr-artifacts.generators.ts`, shared artifact types, and one run/API orchestrator. Empty branches or cherry-picks of the same monolithic commit would misstate independence, so no placeholder branches were created.

## Shared foundation

The implementation has one shared corpus and one provenance model. `slr-artifacts.corpus.ts` builds the corpus from included, non-duplicate studies, completed consensus values, reviewer evidence, quality assessments, synthesis themes, and their evidence subcollections. `slr-artifacts.types.ts`, `slr-artifacts.utils.ts`, `slr-artifacts.context.ts`, field-role resolution, and traceability are shared. `slr-artifacts.service.ts` owns run persistence, chunk integrity, review state, and the project-scoped API.

## Dependency graph

```text
Foundation: corpus + ids/provenance + shared types/roles + persistence/API
  ├── A1  synthesis matrix
  ├── A2  research landscape and taxonomy
  ├── A3  argument graph (also uses the corpus provenance and validator)
  ├── A4  quality and confidence
  ├── A5  context, conditions, outcomes
  ├── A6  mechanisms and moderators
  └── A8  evidence gap map
       A3 + A4 ──> A7 contradiction and uncertainty
  A1 + A4 + A7 + A8 ──> A9 research agenda
  A1–A9 + traceability foundation ──> A10 reproducibility package
```

## Safe merge sequence for a future extraction

1. Extract shared corpus, identifiers, provenance, types, persistence, and routes into a foundation change.
2. Merge A1, A2, A3, A4, A5, A6, and A8 after the foundation; these can then be reviewed independently.
3. Merge A7 after A3 and A4.
4. Merge A9 after A1, A4, A7, and A8.
5. Merge A10 after A1–A9 and the traceability foundation.

Until that code extraction is authored and reviewed, the merged `dev` implementation remains the single integration source. Do not describe the requested A1–A10 branches as independent of the shared foundation.
