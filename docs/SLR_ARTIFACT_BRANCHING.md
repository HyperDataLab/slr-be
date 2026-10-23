# SLR artifacts: branch and dependency report

## Shared foundation

The shared foundation is the existing `dev` base plus a named foundation branch in each repository. It owns the shared corpus, provenance, validation, persistence, API client, and workspace shell once. The original integrated branches remain intact: backend `thuy/feat/slr-artifacts-aif-task` at `91b53e1`, frontend `thuy/feat/slr-artifacts-aif-task` at `1b9afa3`.

| Repository | Foundation branch | Base |
|---|---|---|
| `slr-be` | `thuy/feat/slr-artifacts-foundation` | `origin/dev` at `725f812` |
| `slr-fe` | `thuy/feat/slr-artifacts-foundation` | `origin/dev` at `11f2e0d` |

Backend shared code remains in `src/modules/slr-artifacts` (`corpus`, `context`, `types`, `utils`, field roles, A3 validation, service, and routes). Artifact builders are exported through compatibility barrels and live in artifact-specific modules. Frontend shared API/workspace code lives in `SlrArtifactsShared.tsx`, `SlrArtifactsWorkspace.tsx`, and `slrArtifactsService.ts`; each artifact view and focused test is added by its named branch.

## Artifact branches, bases, and direct dependencies

Each A branch is present in both repositories, tracks the corresponding `origin/thuy/feat/...` branch, and was pushed with a normal non-force push. The stack uses the preceding branch as its base to keep shared file edits ordered. Direct artifact dependencies are:

| Artifact | Branch | Stack base | Direct dependencies |
|---|---|---|---|
| A1 | `thuy/feat/slr-a1-knowledge-synthesis-matrix` | Foundation | Shared corpus, types, provenance |
| A2 | `thuy/feat/slr-a2-research-landscape-taxonomy` | A1 | Shared corpus, types |
| A3 | `thuy/feat/slr-a3-scientific-argument-graph` | A2 | Shared corpus, provenance, A3 validation foundation |
| A4 | `thuy/feat/slr-a4-evidence-quality-confidence` | A3 | Shared corpus, types, A2 `LabelGroups` helper |
| A5 | `thuy/feat/slr-a5-context-conditions-outcomes` | A4 | Shared corpus, types, A2 `LabelGroups` helper |
| A6 | `thuy/feat/slr-a6-mechanism-moderator-map` | A5 | Shared corpus, types, A2 `LabelGroups` helper |
| A8 | `thuy/feat/slr-a8-evidence-gap-map` | A6 | Shared corpus, types, A2 `LabelGroups` helper |
| A7 | `thuy/feat/slr-a7-contradiction-uncertainty` | A8 | A3, A4, shared corpus |
| A9 | `thuy/feat/slr-a9-research-agenda` | A7 | A1, A4, A7, A8 |
| A10 | `thuy/feat/slr-a10-traceability-reproducibility` | A9 | A1-A9, traceability foundation |

Review/merge order: A1, A2, A3, A4, A5, A6, A8, A7, A9, A10. A7, A9, and A10 must be reviewed with their dependencies present. The branches are stacked and are not independently mergeable into `dev` before their base branches.

`LabelGroups` is introduced once by A2 and shared by A2, A4, A5, A6, and A8. The later builders import that helper from the A2 base in the stack; they do not carry duplicate grouping implementations.

## Verification

- Backend artifact tests on the A10 tip: 5 files, 78 tests passed. This includes the generator cases for A1-A10, A3 AI/validation, corpus evidence, and persistence.
- Backend TypeScript typecheck and production build passed. OpenAPI generation produced 404 paths.
- Frontend focused tests: one test passed on each A1-A10 branch.
- Frontend full suite on the final A10 tip: 25 files, 69 tests passed with one worker. The default parallel run had a timeout and a PICOC assertion failure under CPU contention; both affected test files passed when rerun individually.
- Frontend lint and production build passed. Build reports existing third-party/chunk-size warnings.
- `git diff --check` passed in both repositories; working trees are clean after the report commit.
