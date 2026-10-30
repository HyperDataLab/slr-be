# Firestore Data Model

This model optimizes for NoSQL, avoiding complex joins and deep nesting, while preventing massive documents.

## 1. Global Collections

### `users`
**Path:** `/users/{userId}` (userId = Firebase Auth UID)
- **Owner:** The user
- **Access:** Read by anyone for profile info, written by the user or admin.
- **Fields:** `email`, `displayName`, `photoURL`, `createdAt`, `updatedAt`, `globalRole` (e.g., ADMIN, USER).

## 2. Project Collections

### `projects`
**Path:** `/projects/{projectId}`
- **Owner:** Project Creator
- **Access:** Read by project members, written by owners/admins.
- **Fields:** `name`, `description`, `status`, `createdAt`, `updatedAt`, `ownerId`.

---
*The following are subcollections under a specific Project*
---

### `members`
**Path:** `/projects/{projectId}/members/{userId}`
- **Fields:** `role` (OWNER, LECTURER, REVIEWER), `joinedAt`.

### `protocol` (Single Document per Project, or Subcollections)
Instead of multiple collections for Research Questions, PICO, and Criteria, if the data is small and always loaded together, we can store it in a single document:
**Path:** `/projects/{projectId}/protocol/main`
- **Fields:**
  - `researchQuestions`: Array of `{ id, text }`
  - `pico`: Object `{ population: [], intervention: [], comparison: [], outcome: [], context: [] }`
  - `inclusionCriteria`: Array of `{ id, text }`
  - `exclusionCriteria`: Array of `{ id, text }`
*(If these grow too large, they can be separated into subcollections, but typically protocols are < 100 items).*

### `searchSources`
**Path:** `/projects/{projectId}/searchSources/{sourceId}`
- **Fields:** `name`, `type` (MANUAL, SEMANTIC_SCHOLAR, etc.), `createdAt`.

### `importBatches`
**Path:** `/projects/{projectId}/importBatches/{batchId}`
- **Fields:** `sourceId`, `importedCount`, `status`, `createdAt`, `createdBy`.

### `papers`
**Path:** `/papers/{paperId}` (one shared collection for every project; a paper belongs to a project through `projectId`, and the same work imported into two projects is two documents)
- **Fields:**
  - **Scope:** `projectId` (required; all project reads filter on it).
  - **Bibliography:** `title`, `normalizedTitle`, `abstract`, `authors` (Array of `{name, affiliation?}`), `doi`, `normalizedDoi`, `year` (number), `journal`, `source`. Stored inline only when `PAPER_BIBLIOGRAPHY_INLINE=true`; otherwise they live only in the Cloudinary Markdown (`metadataFile`) and are merged in by `hydratePaper`. See `docs/PAPER_STORAGE_DESIGN.md`.
  - **State:** `status` (IMPORTED, DUPLICATE, SCREENING_TITLE_ABSTRACT, SCREENING_FULL_TEXT, INCLUDED, EXCLUDED), `isDuplicate`, `isConflict`, `sourceId`, `importBatchId`.
  - **Files (Cloudinary pointers):** `metadataFile {publicId, url, fileName}`, `pdf {storagePath (= Cloudinary public_id), url, fileName, sizeBytes, uploadedAt, processingStatus (PENDING, PROCESSING, COMPLETED, FAILED), grobidExtracted, processingJobId, processingError, fullText (summary only), provisionalTitle}`, legacy mirrors `pdfUrl`, `pdfFileName`.
  - **Timestamps:** `createdAt`, `updatedAt` (ISO strings).
  - **Id:** the document id is repeated in the `id` field (the collection-group lookup `findPaperById` depends on it).

### `reviewProcessPapers`
**Path:** `/projects/{projectId}/reviewProcessPapers/{paperId}`
- **Purpose:** Idempotent membership of a project paper in its canonical review process (`rp_{projectId}`).
- **Fields:** `paperId`, `projectId`, `reviewProcessId`, `status` (`ASSIGNED`), `assignedBy`, `assignedAt`, `updatedAt`.
- **Behavior:** Re-adding an assigned paper does not create another record; the API reports it as skipped.
  
### `screeningDecisions`
**Path:** `/papers/{paperId}/screeningDecisions/{decisionId}`
*(Stored as a subcollection under Paper for strong consistency and easy deletion if a paper is deleted).*
- **Fields:** `reviewerId`, `stage` (TITLE_ABSTRACT, FULL_TEXT), `decision` (INCLUDE, EXCLUDE, UNCERTAIN), `exclusionReasonId`, `comment`, `createdAt`.

### `qualityAssessments`
**Path:** `/papers/{paperId}/qualityAssessments/{assessmentId}`
- **Fields:** `reviewerId`, `answers` (Map of criterionId -> score/comment), `overallScore`, `createdAt`.

### `extractionRecords`
**Path:** `/papers/{paperId}/extractionRecords/{reviewerUid}`
- **Purpose:** One independent record per assigned reviewer and included paper.
- **Fields:** `projectId`, `paperId`, `reviewerId`, `templateId`, `templateVersion`, `citation` (paper snapshot), `draftValues`, submitted `values` when present, `status` (`DRAFT`, `SUBMITTED`, `REOPENED`), `version`, `createdAt`, `updatedAt`, and `submittedAt` when submitted.
- **Value shape:** Values are keyed by field ID; typed values may include `stringValue`, `numericValue`, `booleanValue`, `optionId` or `optionIds`, with optional `isNotReported` and `evidenceCoordinates`. Matrix fields store values with their column and row identity. Existing values/evidence are preserved when a reviewer saves updated fields.


### `extractionRecords/consensus` (Leader workflow)
**Path:** `/papers/{paperId}/extractionRecords/consensus`
- **Purpose:** The leader's consensus draft and current final record for the assigned paper.
- **Fields:** `projectId`, `paperId`, `templateId`, `templateVersion`, `reviewerIds`, `citation`, `values`, `findings`, `status` (`DRAFT`, `COMPLETED`, `REOPENED`), `version`, `createdAt`, `updatedAt`, optional `completedAt`.
- Leader consensus reads may return a read-only preview with one submitted reviewer and the other reviewer marked `DRAFT`; consensus checks, draft writes and finalization require both assigned reviewer records to be submitted. Finalization validates required fields; explicit `{isNotReported: true}` satisfies a required value, while blank required values are rejected. Findings must have no `PENDING` status to finalize.

### Consensus version archive
**Path:** `/papers/{paperId}/extractionRecords/consensus/versions/{version}`
- **Purpose:** Stores the completed consensus snapshot when leaders reopen it.
- **Fields:** Archived consensus record, including the completed values, findings, template version and record version.

### `extractionCommentThreads`
**Path:** `/papers/{paperId}/extractionCommentThreads/{base64url(reviewerUid:fieldId)}`
- **Purpose:** Field-specific comment thread for one assigned reviewer.
- **Fields:** `projectId`, `paperId`, `fieldId`, `reviewerId`, `comments` (array of `{ id, userId, text, version, createdAt, updatedAt }`), thread `version`, `updatedAt`.
- REVIEWER reads their own thread and adds comments only while their record is `DRAFT` or `REOPENED`; OWNER/LECTURER can read threads after both submissions.

### `extractionAuditLogs`
**Path:** `/papers/{paperId}/extractionAuditLogs/{auditId}`
- **Purpose:** Per-paper audit trail for extraction workflow actions.
- **Fields:** `id`, `projectId`, `paperId`, `actorId`, `action`, `fieldIds`, `version`, `createdAt`; reopen events may also include `reason`.
- Reviewer audit queries are restricted to events whose `actorId` is that reviewer.

### Project extraction phase metadata
**Path:** `/projects/{projectId}.dataExtraction`
- **Purpose:** Stores extraction phase state and concurrency version.
- **Fields:** `status` (`1` in progress, `2` completed), `statusText`, `version`, `startedAt`, `updatedAt`, and `completedAt` when completed.
- Completion is allowed only when every `INCLUDED` paper has an assignment, both assigned reviewer records are `SUBMITTED`, and a valid `COMPLETED` consensus record whose findings contain no `PENDING` entries.
### `extractionAssignments`
**Path:** `/projects/{projectId}/extractionAssignments/{paperId}`
- **Purpose:** Canonical assignment for one Phase 1 `INCLUDED` paper.
- **Fields:** `projectId`, `paperId`, exactly two distinct `reviewerIds`, `templateId`, `templateVersion`, assignment `version`, `assignedBy`, `assignedAt`, `updatedAt`.
- **Invariant:** Both reviewer UIDs must have the project role `REVIEWER`; assignment cannot be changed after extraction records exist.

### `extractionTemplates`
**Path:** `/projects/{projectId}/extractionTemplates/{templateId}`
- **Fields:** `projectId`, `templateId`, `dataExtractionProcessId` (historical metadata only; never used as a canonical URL/API identifier), `name`, `description`, FE-shaped `sections`/`fields`, `version`, `createdAt`, `updatedAt`.
- **Version snapshots:** `/projects/{projectId}/extractionTemplates/{templateId}/versions/{version}` stores the immutable schema used by an assignment.
- **Lifecycle:** Project-owned; delete is rejected while any extraction assignment references the template.

### `templates`
**Path:** `/projects/{projectId}/templates/{templateId}`
- **Fields:** `type` (`QUALITY`), `schema` (JSON definition of QA form fields).

### `prismaReports`
**Path:** `/projects/{projectId}/prismaReports/{reportId}`
- **Fields:** Snapshot of PRISMA counts, `generatedAt`, `generatedBy`.

### `auditLogs`
**Path:** `/projects/{projectId}/auditLogs/{auditId}`
- **Fields:** `action`, `userId`, `entityType`, `entityId`, `details` (JSON), `createdAt`.
