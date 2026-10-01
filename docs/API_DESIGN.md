# API Design

## Base URL
`/api`

## Response Format
Standard JSON Envelope:
```json
// Success
{
  "success": true,
  "data": { ... }
}

// Error
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description"
  }
}
```

---

## Endpoints Summary

### Auth / Users
- `POST /api/auth/sync` - Sync authenticated Firebase user to Firestore.
- `GET /api/users/me` - Get current user profile.

### Projects
- `GET /api/projects` - List projects current user is a member of.
- `POST /api/projects` - Create a new project.
- `GET /api/projects/:projectId` - Get project details.
- `PUT /api/projects/:projectId` - Update project details.
- `DELETE /api/projects/:projectId` - Delete project (Owner only).
- `POST /api/projects/:projectId/activate` - Activate a draft project (Owner only).
- Project list and detail responses include the caller's `role` (1 Owner, 2 Lecturer, 3 Reviewer), `roleText`, `isLeader`, and the project's `leader` summary.
- `GET /api/projects/:projectId/my-membership` - Get the caller's project role, including `roleNumber`, `roleText`, and `isLeader`.
- `PUT /api/projects/:projectId/members/:userId` - Change a member role; setting `OWNER` transfers project leadership to that member.

### Review Process Compatibility
- `GET /api/review-processes/:reviewProcessId` - Get the live review-process overview, including assigned, included, and excluded paper totals.
- `GET /api/projects/:projectId/review-processes` - Get the live canonical review process for a project.
- `POST /api/review-processes/:reviewProcessId/papers` - Add selected project papers to the canonical review process (`rp_<projectId>`); repeated additions are skipped idempotently.
- `POST /api/review-processes/:reviewProcessId/papers/add-from-filter-setting` - Add all papers matching a saved Paper Pool filter.

### Study Selection Compatibility
- `GET /api/study-selection/sp_<projectId>/assigned-papers` - Return papers transferred to the review process with frontend pagination and screening status.
- `GET /api/study-selection/sp_<projectId>/title-abstract/papers` - Title/abstract screening queue.
- `GET /api/study-selection/sp_<projectId>/full-text/papers` - Full-text screening queue.
- `GET /api/study-selection/sp_<projectId>/statistics` - Live screening totals.
- `GET /api/study-selection/sp_<projectId>/papers/:paperId` - Paper details and decisions.
- `POST /api/study-selection/sp_<projectId>/papers/:paperId/decision` - Submit numeric frontend decision (`0 = Include`, `1 = Exclude`).
- `GET /api/selection-criteria/process/sp_<projectId>` - Optional criteria projection; returns an empty collection until criteria persistence is configured.

### Members
- `GET /api/projects/:projectId/members` - List project members.
- `POST /api/projects/:projectId/members` - Invite or add a member.
- `PUT /api/projects/:projectId/members/:userId` - Update member role.
- `DELETE /api/projects/:projectId/members/:userId` - Remove member.

### Protocol (PICO, Research Questions, Criteria)
- `GET /api/projects/:projectId/protocol` - Get full protocol.
- `PUT /api/projects/:projectId/protocol` - Update protocol details.
- `GET /api/projects/:projectId/picos` - Compatibility projection of the protocol PICO-C data for the current frontend.
- `GET /api/projects/:projectId/research-questions` - Compatibility projection of protocol research questions.
- `GET /api/projects/:projectId/search-questions` - Legacy alias for the research-question projection.

### Papers & Identification
- `GET /api/projects/:projectId/papers` - List papers with pagination and filters (status, search). The Paper Pool view excludes records resolved as duplicates (`status=DUPLICATE` or `isDuplicate=true`); those records remain available through the Deduplication endpoints for audit/history.
- `POST /api/projects/:projectId/papers` - Add a paper manually.
- `POST /api/projects/:projectId/papers/import` - Bulk import papers (e.g. from external API or file).
- `GET /api/projects/:projectId/papers/:paperId` - Get paper details.
- `GET /api/papers/:paperId` - Get paper details through the frontend compatibility contract.
- `DELETE /api/projects/:projectId/papers/:paperId` - Delete paper.

### Deduplication
- `GET /api/projects/:projectId/duplicate-pairs` - List detected duplicate pairs with pagination and filters.
- `PATCH /api/projects/:projectId/duplicate-pairs/:pairId/resolve` - Keep both papers or confirm the duplicate.
- `POST /api/projects/:projectId/deduplication/run` - Run automatic deduplication.

### Screening
- `POST /api/projects/:projectId/papers/:paperId/screening-decisions` - Submit a screening decision (Include/Exclude/Uncertain).
- `GET /api/projects/:projectId/screening/conflicts` - Get list of conflicting screening decisions.
- `POST /api/projects/:projectId/screening/resolve-conflict` - Resolve conflict.

### Quality Assessment & Data Extraction
- `GET /api/projects/:projectId/templates` - List templates (Quality, Extraction).
- `POST /api/projects/:projectId/templates` - Create a template.
- `POST /api/projects/:projectId/papers/:paperId/extraction` - Submit extracted data.
- `GET /api/projects/:projectId/papers/:paperId/extraction` - Get extracted data.

### PRISMA
- `GET /api/projects/:projectId/prisma` - Live PRISMA calculations.
- `POST /api/projects/:projectId/prisma/reports` - Create a historical snapshot report.
- `GET /api/projects/:projectId/prisma/reports` - List saved reports.

### AI & GROBID
- `POST /api/projects/:projectId/papers/:paperId/process-pdf` - Trigger GROBID full-text extraction & embedding.
- `POST /api/projects/:projectId/ai/screen-assistance` - Get AI recommendation for screening a paper.
