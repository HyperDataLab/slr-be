# SLR artifacts shared foundation

Base: `dev` (`725f81239ecca0a2b5b406d05a4bb325a5d1a471`).

This branch is the shared base for artifact-specific follow-up branches. The shared implementation remains single-source in `src/modules/slr-artifacts`:

- `slr-artifacts.corpus.ts`: build the project corpus from included, non-duplicate studies and resolved synthesis inputs.
- `slr-artifacts.context.ts`, `slr-artifacts.types.ts`, `slr-artifacts.utils.ts`, `slr-artifacts.field-roles.ts`: shared context, identifiers, provenance, field-role resolution, and types.
- `slr-artifacts.a3.validation.ts`: shared A3 graph and provenance validation.
- `slr-artifacts.service.ts`, `slr-artifacts.routes.ts`: run persistence, integrity checks, review state, and project API.

These shared files are maintained here and must not be copied into artifact branches. The existing integrated A1-A10 implementation is already part of the base history. Each follow-up branch therefore uses a forward, artifact-scoped refactor or improvement and keeps its tests with that artifact. The old aggregate task branch is retained as historical source.

Artifact dependency graph:

```text
Foundation ──> A1, A2, A3, A4, A5, A6, A8
A3 + A4 ──> A7
A1 + A4 + A7 + A8 ──> A9
A1-A9 + traceability foundation ──> A10
```

Review order: A1, A2, A3, A4, A5, A6, A8, A7, A9, A10.
