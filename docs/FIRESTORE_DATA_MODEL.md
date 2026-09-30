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
- **Fields:** `role` (OWNER, ADMIN, REVIEWER, VIEWER), `joinedAt`.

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
**Path:** `/projects/{projectId}/papers/{paperId}`
- **Fields:**
  - **Metadata:** `title`, `abstract`, `authors` (Array), `doi`, `year`, `journal`.
  - **State:** `status` (IMPORTED, DUPLICATE, TITLE_ABSTRACT, FULL_TEXT, INCLUDED, EXCLUDED).
  - **PDF:** `storagePath`, `processingStatus` (PENDING, PROCESSED, FAILED).
  - **Timestamps:** `createdAt`, `updatedAt`.

### `reviewProcessPapers`
**Path:** `/projects/{projectId}/reviewProcessPapers/{paperId}`
- **Purpose:** Idempotent membership of a project paper in its canonical review process (`rp_{projectId}`).
- **Fields:** `paperId`, `projectId`, `reviewProcessId`, `status` (`ASSIGNED`), `assignedBy`, `assignedAt`, `updatedAt`.
- **Behavior:** Re-adding an assigned paper does not create another record; the API reports it as skipped.
  
### `screeningDecisions`
**Path:** `/projects/{projectId}/papers/{paperId}/screeningDecisions/{decisionId}`
*(Stored as a subcollection under Paper for strong consistency and easy deletion if a paper is deleted).*
- **Fields:** `reviewerId`, `stage` (TITLE_ABSTRACT, FULL_TEXT), `decision` (INCLUDE, EXCLUDE, UNCERTAIN), `exclusionReasonId`, `comment`, `createdAt`.

### `qualityAssessments`
**Path:** `/projects/{projectId}/papers/{paperId}/qualityAssessments/{assessmentId}`
- **Fields:** `reviewerId`, `answers` (Map of criterionId -> score/comment), `overallScore`, `createdAt`.

### `extractionRecords`
**Path:** `/projects/{projectId}/papers/{paperId}/extractionRecords/{recordId}`
- **Fields:** `reviewerId`, `data` (Map of fieldId -> extracted value), `createdAt`, `updatedAt`.

### `templates`
**Path:** `/projects/{projectId}/templates/{templateId}`
- **Fields:** `type` (QUALITY, EXTRACTION), `schema` (JSON definition of form fields).

### `prismaReports`
**Path:** `/projects/{projectId}/prismaReports/{reportId}`
- **Fields:** Snapshot of PRISMA counts, `generatedAt`, `generatedBy`.

### `auditLogs`
**Path:** `/projects/{projectId}/auditLogs/{auditId}`
- **Fields:** `action`, `userId`, `entityType`, `entityId`, `details` (JSON), `createdAt`.
