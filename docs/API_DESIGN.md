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

### Members
- `GET /api/projects/:projectId/members` - List project members.
- `POST /api/projects/:projectId/members` - Invite or add a member.
- `PUT /api/projects/:projectId/members/:userId` - Update member role.
- `DELETE /api/projects/:projectId/members/:userId` - Remove member.

### Protocol (PICO, Research Questions, Criteria)
- `GET /api/projects/:projectId/protocol` - Get full protocol.
- `PUT /api/projects/:projectId/protocol` - Update protocol details.

### Papers & Identification
- `GET /api/projects/:projectId/papers` - List papers with pagination and filters (status, search).
- `POST /api/projects/:projectId/papers` - Add a paper manually.
- `POST /api/projects/:projectId/papers/import` - Bulk import papers (e.g. from external API or file).
- `GET /api/projects/:projectId/papers/:paperId` - Get paper details.
- `DELETE /api/projects/:projectId/papers/:paperId` - Delete paper.

### Deduplication
- `POST /api/projects/:projectId/deduplication/run` - Run automatic deduplication.
- `POST /api/projects/:projectId/deduplication/resolve` - Manually merge or confirm duplicate.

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
