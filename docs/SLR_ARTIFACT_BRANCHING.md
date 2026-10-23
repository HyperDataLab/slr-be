# SLR artifact branch status and safe split plan

## Git audit

The requested artifact branches do not exist in either repository. Refreshed remote refs showed no `origin/thuy/feat/slr-a1-*` through `origin/thuy/feat/slr-a10-*` branches.

The backend implementation entered the shared history in one monolithic commit, `f3d6025295a66a5f03360ed07e0909eae171411f`, then was merged to `dev` by PR #91 at `725f812`. The current shared backend base is `origin/dev` at `725f812`. The frontend artifact workspace is still on the pushed aggregate branch `thuy/feat/slr-artifacts-aif-task` at `1b9afa3`; the shared frontend base is `origin/dev` at `11f2e0d`.

The existing aggregate branches and commits are preserved. No requested A1-A10 branch was created: pointing ten empty refs at `dev` would not create artifact-specific work, and copying the aggregate implementation to each branch would duplicate code. Reconstructing ten original feature branches from the already merged backend commit would require splitting shared types, orchestration, tests, and frontend workspace changes; it cannot be done by moving the existing commits without rewriting shared history.

## Shared foundation

Use the existing `dev` branch as the shared foundation. It contains one corpus builder, provenance model, A3 validator, shared types, persistence service, and project API. The artifact branches must consume these shared services rather than duplicate them.

The current integrated backend already generates all ten artifacts from the shared corpus. Consequently, any new branch based on current `dev` can only add a forward refactor or artifact-specific improvement; it cannot truthfully claim that its existing generator implementation was introduced by that branch.

## Requested branch names, dependencies, and current status

| Artifact branch | Base for a future split | Depends on | Commit | Push | Test status |
|---|---|---|---|---|---|
| `thuy/feat/slr-a1-knowledge-synthesis-matrix` | `origin/dev` (`725f812`) | shared corpus, types, provenance | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts`, `tests/slr-artifacts.theme-evidence.test.ts` |
| `thuy/feat/slr-a2-research-landscape-taxonomy` | `origin/dev` (`725f812`) | shared corpus, types | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a3-scientific-argument-graph` | `origin/dev` (`725f812`) | shared corpus, provenance, A3 validation foundation | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.a3-validation.test.ts`, `tests/slr-artifacts.a3-ai.test.ts` |
| `thuy/feat/slr-a4-evidence-quality-confidence` | `origin/dev` (`725f812`) | shared corpus, types | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a5-context-conditions-outcomes` | `origin/dev` (`725f812`) | shared corpus, types | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a6-mechanism-moderator-map` | `origin/dev` (`725f812`) | shared corpus, types | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a7-contradiction-uncertainty` | `origin/dev` (`725f812`) | A3, A4, shared corpus | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a8-evidence-gap-map` | `origin/dev` (`725f812`) | shared corpus, types | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a9-research-agenda` | `origin/dev` (`725f812`) | A1, A4, A7, A8 | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts` |
| `thuy/feat/slr-a10-traceability-reproducibility` | `origin/dev` (`725f812`) | A1-A9, traceability foundation | Not created | N/A | Not run on this branch; current coverage: `tests/slr-artifacts.generators.test.ts`, `tests/slr-artifacts.service.test.ts` |

The frontend task branch is based on its existing aggregate commit and is not a replacement for these ten backend branches. Its current artifact UI test is `src/pages/reviewProcess/synthesisExecution/SlrArtifactsWorkspace.test.tsx`.

## Dependency graph and proposed merge order

```text
origin/dev: shared corpus + provenance + validation + persistence + API
  ├── A1
  ├── A2
  ├── A3
  ├── A4
  ├── A5
  ├── A6
  └── A8
       A3 + A4 ──> A7
  A1 + A4 + A7 + A8 ──> A9
  A1-A9 + traceability foundation ──> A10
```

Suggested review order: A1, A2, A3, A4, A5, A6, A8, A7, A9, A10. A7, A9, and A10 must not be represented as independently mergeable until their dependencies are present.

To create real artifact-specific branches without rewriting existing history, first prepare a reviewable forward refactor on top of `dev`: separate mixed generators and tests by artifact, then split the frontend workspace into a shared shell and artifact-specific views. Branches can then contain only their own forward changes, with direct dependencies listed above. Until that refactor exists, the correct Git state is to keep the existing integrated implementation and avoid publishing empty or duplicate branches.
