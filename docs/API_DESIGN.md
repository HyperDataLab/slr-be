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

### Public Agent Screening API
- Reviewer setup: `POST /api/projects/:projectId/ai-review/agents/:agentId/tasks` creates a task with `{ paperId, stage: "TITLE_ABSTRACT" | "FULL_TEXT", taskKind: "screening" }`; access is scoped to that reviewer and the paper must be assigned to them. The selected stage must still be active. `FULL_TEXT` task creation requires `paper.status === "SCREENING_FULL_TEXT"` and an attached PDF with extraction pending, processing, or completed; otherwise return `409 TASK_STAGE_INACTIVE`, `FULLTEXT_STAGE_NOT_READY`, `FULLTEXT_NOT_AVAILABLE`, or `FULLTEXT_UNAVAILABLE`.
- Project owner setup: `POST /api/projects/:projectId/agents/:agentId/screening-access` issues a project-scoped screening capability, and `POST /api/projects/:projectId/agents/:agentId/screening-tasks` creates an advisory task for a paper in the active requested stage. These tasks have no reviewer owner and never count as human votes or quorum. The token capability is distinct from `extraction:leader` and cannot access reviewer-scoped tasks.
- `GET /api/agent/v1/tasks?stage=TITLE_ABSTRACT|FULL_TEXT` - List tasks visible to the agent's project/reviewer access, optionally filtered to one screening round. Pending tasks for stages the paper has left are omitted; completed tasks remain available as history. Pagination cursors must be reused with the same stage filter.
- `GET /api/agent/v1/tasks/:taskId` - Read an assigned screening task, protocol criteria, and paper metadata. Returns `409 TASK_STAGE_INACTIVE` for a pending task whose paper has since moved to another stage.
- `GET /api/agent/v1/tasks/:taskId/markdown` - Read extracted full text for a Full Text task.
- `POST /api/agent/v1/tasks/:taskId/result` - Submit the agent's advisory recommendation. It completes only the agent task and never creates a human screening vote or counts toward consensus.

Screening task payloads include `reviewPolicy: { role: "ADVISORY_ONLY", consensusEligible: false, humanDecisionRequired: true, stage, scope, allowedRecommendations }`. The scope explains that Title & Abstract advancement is not final inclusion and that Full Text inclusion is still an agent recommendation. Recommendations are stage-specific:

| Stage | Canonical `decision` values | Meaning |
| --- | --- | --- |
| `TITLE_ABSTRACT` | `ADVANCE_TO_FULL_TEXT`, `EXCLUDE`, `UNCERTAIN` | Whether the assigned reviewer should advance the paper for full-text assessment. `ADVANCE_TO_FULL_TEXT` is not final inclusion; `INCLUDE` is rejected for this stage. |
| `FULL_TEXT` | `INCLUDE`, `EXCLUDE`, `UNCERTAIN` | Full-text eligibility recommendation. |

Example result body: `{ "decision": "ADVANCE_TO_FULL_TEXT", "reasoning": "The title and abstract meet the population and topic criteria.", "data": { "evidence": ["abstract"] } }`. The completed task result is tagged with `kind: "ADVISORY_RECOMMENDATION"`, its `stage`, and `consensusEligible: false`. Only votes submitted through the reviewer screening workflow count toward the two-reviewer consensus; disagreement or uncertainty is routed to the leader.
