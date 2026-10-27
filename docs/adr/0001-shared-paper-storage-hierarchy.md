# ADR 0001: Shared paper repository with classification folders

- Status: Accepted
- Date: 2026-10-26

## Context

Paper files were originally stored under project folders. A canonical Work/Artifact Registry now lets multiple project memberships reference one scientific work, but a folder layout and cross-project sharing policy were still open decisions.

## Decision

Store permanent files in the shared Cloudinary repository under:

```text
repository/j/{journal}/v/{volume}/d/{domain}/f/{field}/s/{subfield}/t/{primaryTopic}/w/{workKey}/{area}/{artifact}
```

Folder keys are abbreviated to keep Cloudinary `public_id` below the provider's length limit; `workKey` and artifact file names are deterministic compact keys, while full IDs stay in Firestore. The hierarchy still represents journal → volume → OpenAlex domain → field → subfield → primary topic → Work.

Firestore remains the source of truth for canonical metadata, OpenAlex classification, artifact IDs, checksums, versions, and exact Cloudinary addresses. `storageLocation` is recorded as a placement snapshot on Work; changing journal, volume, or classification does not move existing files. Secondary topics remain queryable metadata and do not create duplicate file copies. Missing hierarchy values use `unclassified`.

All project memberships in the same SLR instance may reference a Work's artifacts. Routes continue to authenticate users or project-scoped API keys; Cloudinary assets use authenticated delivery and short-lived URLs. An artifact marked `RESTRICTED` keeps its narrower project allowlist.

Direct uploads use a temporary authenticated `repository/staging/{projectId}` location. Finalize validates the uploaded asset, copies it into the Work hierarchy, and updates the project membership/Artifact Registry. Legacy project assets remain readable and are not automatically deleted.

## Alternatives considered

1. **Folder by `workId` only.** It gives the most stable path, but was not selected because the user asked for a journal/volume/OpenAlex hierarchy that can be browsed in Cloudinary.
2. **Duplicate one file per project or topic.** Rejected because it creates redundant binaries and version drift.
3. **Move files whenever taxonomy or bibliography changes.** Rejected because moving an asset invalidates existing references and creates a multi-system migration operation.

## Consequences

- One artifact has one physical location and one registry identity; matching SHA-256 PDFs can be reused across projects.
- The path can reflect the first-known or initial classification even after metadata changes. Consumers must use Work/artifact IDs and Firestore pointers, never reconstruct a Cloudinary path from current metadata.
- A resumable copy/verify migration now updates pointers for all registered Work artifacts. Missing metadata files can be reconstructed from canonical Firestore metadata as a new artifact version; legacy sources are retained and marked FAILED when absent.
- Cross-project visibility is a system-level repository choice; project workflow records remain independent.

See [Research Repository V2](../RESEARCH_REPOSITORY_V2.md) for the schema and rollout details.
