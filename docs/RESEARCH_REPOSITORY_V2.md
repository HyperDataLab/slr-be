# Research Repository V2 — storage design and rollout

## Goals and boundaries

`researchWorks/{workId}` owns canonical bibliographic metadata and content availability. A project paper remains a separate review membership at `projects/{projectId}/papers/{paperId}`; its screening, QA, extraction, assignment, comment, audit, and synthesis subcollections stay under the project. Cloudinary stores bytes only. Firestore is the catalog and artifact registry. This design does not add search, embeddings, AI analysis, or a taxonomy crawler.

The accepted physical hierarchy and shared-access decision are recorded in [ADR 0001](./adr/0001-shared-paper-storage-hierarchy.md).

## Firestore schema

```text
researchWorks/{workId}
  schemaVersion: 2
  canonicalMetadata: { title, normalizedTitle, abstract, authors[], doi, normalizedDoi,
    openAlexId, externalIdentifiers{}, publicationYear, publicationDate, venue,
    journal, journalIssn, volume, issue, pages, publisher, language, publicationType, keywords[] }
  identifiers: { doi?, openAlexId?, external{}, aliases[] }
  classification: { primaryTopicId?, topicIds[], subfieldIds[], fieldIds[], domainIds[], taxonomyVersion? }
  storageLocation: immutable repository-relative hierarchy snapshot
  contentAvailability: { hasPdf, hasFullText, currentPdfArtifactId?, currentFullTextArtifactId?, processingStatus }
  accessPolicy: { visibility: PROJECT_SCOPED | RESTRICTED, allowedProjectIds[] }
  metadataProvenance: { source, sourcePriority, retrievedAt, schemaVersion }
  createdAt, updatedAt
  sourceRecords/{sourceRecordId}: provider, externalId, sourceUrl, retrievedAt, originalMetadata
  artifacts/{artifactId}: artifactId, workId, kind, version, checksum, contentType,
    storageProvider, publicId, resourceType, deliveryType, sizeBytes, status,
    sourceArtifactId, processingRunId, schemaVersion, accessPolicy, createdAt, updatedAt
  documentStructures/{structureId}: sourceArtifactId, sectionsArtifactId, parserVersion,
    sectionCount, status

researchIdentifiers/{identifierKey}: identifierType, normalizedValue, workId, updatedAt
researchTaxonomyDomains/{openAlexId}, researchTaxonomyFields/{openAlexId},
researchTaxonomySubfields/{openAlexId}, researchTaxonomyTopics/{openAlexId}
researchTaxonomySyncs/openalex: taxonomyVersion, synchronizedAt, nodeCount

projects/{projectId}/papers/{paperId}: existing project-local workflow fields + workId
```

Canonical metadata validation is versioned (`schemaVersion: 2`) and enforced by Zod. Source snapshots are append-only/idempotent records, keyed from provider, external identifier, and snapshot. Source priority selects which snapshot populates canonical fields; lower-priority imports remain in provenance. Current taxonomy references are IDs, not nested copies. PICOC topic suggestions remain separate from the canonical taxonomy.

## Identity and duplicate handling

1. Normalize and resolve DOI.
2. Resolve normalized OpenAlex ID.
3. Resolve trusted external IDs (`externalIdentifiers`).
4. Without these, create an internal Work. A normalized-title fingerprint is a candidate hint only; it never merges Works.

Identifier mappings and Work/source record writes share a Firestore transaction. If supplied mappings already point at different Works, the import fails with `IDENTIFIER_CONFLICT`; it does not merge them. A Work ID is a stable SHA-256-derived internal ID for DOI/OpenAlex/trusted external IDs and a random UUID for identifier-free records. Preprints/versions are not implicitly unified. Project-local duplicate decisions remain independent and unchanged.

## Cloudinary layout and artifact lifecycle

New permanent Work artifacts use:

```text
slr-system/repository/j/{journalKey}/v/{volumeKey}/d/{domainId}/f/{fieldId}/s/{subfieldId}/t/{primaryTopicId}/w/{workKey}/originals/{artifactFile}
slr-system/repository/j/{journalKey}/v/{volumeKey}/d/{domainId}/f/{fieldId}/s/{subfieldId}/t/{primaryTopicId}/w/{workKey}/metadata/{artifactFile}
slr-system/repository/j/{journalKey}/v/{volumeKey}/d/{domainId}/f/{fieldId}/s/{subfieldId}/t/{primaryTopicId}/w/{workKey}/processing/{runKey}/{artifactFile}
slr-system/repository/j/{journalKey}/v/{volumeKey}/d/{domainId}/f/{fieldId}/s/{subfieldId}/t/{primaryTopicId}/w/{workKey}/structured/{artifactFile}
slr-system/repository/staging/{projectId}/{uploadId}.pdf   (temporary direct-upload landing area)
```

The compact folder keys (`j/v/d/f/s/t/w`) keep Cloudinary `public_id` values below its path-length limit while retaining the selected journal → volume → OpenAlex domain → field → subfield → primary topic → Work hierarchy. Journal folders use ISSN when present and a short normalized name plus fingerprint otherwise. OpenAlex Domain/Field/Subfield/Topic IDs form the taxonomy path; only the primary Topic selects one physical folder. Secondary topics remain queryable in Firestore. Missing values use `unclassified`. `storageLocation` is a Work snapshot; metadata corrections do not move artifacts. The storage cutover can update a pre-cutover snapshot once to the compact scheme. New Paper API and public direct uploads land in `repository/staging`; finalization verifies and copies them into the canonical Work location, leaving the legacy upload intact for reconciliation.

Current PDF, metadata, and GROBID full-text bytes remain immutable. A replacement creates another artifact version and changes the current pointer only after successful upload and registry verification. Artifact states are `PENDING → UPLOADING → READY | FAILED`; processing outputs may pass through `PROCESSING`. Firestore and Cloudinary are not atomic: retry with deterministic/idempotent artifact identity, preserve incomplete records, and reconcile registry entries against Cloudinary. Never delete an artifact merely because one project membership is deleted. Cleanup must be a separate reference-aware reconciliation operation.

New Works and artifacts use `SYSTEM_WIDE` visibility within this SLR instance, matching the selected shared-library behavior. Access still goes through SLR authentication/project authorization; raw Cloudinary public IDs are not a public download interface, and authenticated assets receive short-lived signed URLs. `RESTRICTED` artifacts can still override Work-wide access. Existing legacy records continue to resolve through their registered Work/artifact pointers. No production Cloudinary files are moved/deleted by this change.

## Backward compatibility

The Paper API shape and IDs remain project-scoped. `workId` is additive. Bibliography reads continue to hydrate older project Paper records from their Markdown companion. New canonical metadata is stored in Firestore; `PAPER_BIBLIOGRAPHY_INLINE` is a legacy serialization setting and must not decide canonical Work metadata. No screening/extraction subcollection is moved. Existing project-first Cloudinary assets stay addressable and can be registered without copying.

## Migration plan

1. **Expand:** deploy schema, identity resolver, registry, taxonomy persistence, and additive `workId`.
2. **Backfill:** `npm run migrate:research-repository` defaults to dry-run. It reports scanned/migrated/skipped/conflicts/failures and can scope to `--project {id}`. `--apply` is rejected unless `FIRESTORE_EMULATOR_HOST` is configured; this repository change cannot run against production. Re-running is idempotent because existing `workId` memberships are skipped and Work/identifier/artifact writes use deterministic keys.
3. **Dual read:** APIs continue to serve legacy project Paper fields and Markdown hydration while canonical reads are introduced service-side.
4. **Verify:** `npm run migrate:research-repository -- --verify [--project {id}]` is read-only and reports current PDF pointer mismatches plus SHA-256 matches/mismatches for registered artifacts with checksums. Resolve identifier conflicts explicitly. Run it only in an approved environment with the intended Firebase and Cloudinary credentials.
5. **Cutover:** only after environment-specific validation, route canonical metadata reads and new upload/signature paths through the repository.
6. **Retire:** remove Markdown bibliography fallback and `PAPER_BIBLIOGRAPHY_INLINE` only after all records and clients have migrated.

`npm run migrate:repository-storage` defaults to a dry-run. `--apply` requires `FIRESTORE_EMULATOR_HOST`, copies source assets to authenticated compact Work paths, verifies SHA-256 before pointer updates, and retains source assets. It updates Work artifact records, project Paper pointers, PDF processing jobs, and analysis-run manifests. It is resumable: the same destination is checksum-checked before pointers are updated. If a legacy `METADATA_SNAPSHOT` source returns 404 using both Cloudinary delivery types, the script creates a new version from canonical Work metadata, links it to the missing artifact, updates current pointers, and marks the missing artifact FAILED. Other missing assets remain unchanged and are reported as failures.

On 2026-10-26, the migration ran against the configured Firestore emulator: 5 projects, 42 project papers, and all 71 Works in the repository (including Works with no current project membership). All 81 READY artifacts now use the compact hierarchy, with maximum public_id length 202. Twenty-four missing metadata snapshots were reconstructed from canonical Firestore metadata; their source artifact records were marked FAILED and linked through lineage. Legacy Cloudinary assets were retained. Follow-up repository verification for project papers reported 41 SHA-256 matches, 0 checksum mismatches, 8 PDF pointer checks, 0 pointer mismatches, and 0 failures; each migrated destination was also checksum-verified before pointer update. No Firebase data or legacy Cloudinary asset was deleted.

Production backfill, Cloudinary moves/deletes, and access-policy changes require an operator-controlled deployment window. The migration script refuses to apply unless a Firestore emulator is configured and never deletes source assets.

## Implemented service surface

- `ResearchRepositoryService.resolveOrCreateWork`: schema validation, identity resolution, source provenance, conflict checks, and transaction-safe identifier mapping.
- `ResearchRepositoryService.registerArtifact` / `listArtifacts`: idempotent artifact registration and current content pointers.
- `ResearchRepositoryService.linkProjectPaper`: adds canonical membership reference while verifying the Work exists.
- `ResearchTaxonomyService`: stores and reads the four taxonomy levels; it does not fetch OpenAlex.
- `migrate:research-repository`: resumable dry-run/emulator-only backfill.
- `migrate:repository-storage`: resumable copy/verify/pointer migration for Cloudinary assets.

## Remaining migration work before full cutover

Remaining project-first Cloudinary assets are retained as legacy copies for reconciliation; current Firestore pointers use the Work hierarchy where migration verification succeeded. Signed upload endpoints use authenticated `repository/staging` paths; finalize verifies the staged or legacy asset and writes the permanent artifact under the Work hierarchy. Cross-project reuse is enforced by the SLR service layer; API keys and authenticated routes must still scope the caller to a valid project.
