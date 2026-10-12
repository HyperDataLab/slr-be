# AI Agent Task API Contract

This contract describes how an external AI agent retrieves assigned papers, reads their full text, and submits review results.

## 1. Base URL and authentication

Use the backend API base URL, for example:

```text
https://<backend-host>/api
```

Every agent endpoint requires the project-scoped token issued when a project owner connects the agent. Send it as a bearer token:

```http
Authorization: Bearer <project-agent-token>
```

The token scopes requests to one agent and one project. The server rejects inactive tokens and does not return tasks belonging to another project. Never put the token in source code or logs.

All JSON success responses use this envelope:

```json
{
  "success": true,
  "data": {}
}
```

Errors use:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description"
  }
}
```

## 2. Retrieve a page of assigned tasks

```http
GET /api/agent/v1/tasks?limit=25&cursor=<nextCursor>
```

Query parameters:

| Parameter | Required | Rules |
| --- | --- | --- |
| `limit` | No | Integer from 1 to 100; defaults to 50 |
| `cursor` | No | `nextCursor` returned by the previous page; cursor must belong to this token's project |

Example:

```bash
curl --fail-with-body \
  -H "Authorization: Bearer $AGENT_TOKEN" \
  "$API_BASE_URL/agent/v1/tasks?limit=25"
```

Response shape:

```json
{
  "success": true,
  "data": {
    "project": {
      "id": "project-id",
      "name": "Example review",
      "researchQuestions": [],
      "inclusionCriteria": [],
      "exclusionCriteria": []
    },
    "items": [
      {
        "id": "task-id",
        "agentId": "agent-id",
        "projectId": "project-id",
        "projectName": "Example review",
        "paperId": "paper-id",
        "paperTitle": "Paper title",
        "instructions": "Review against the project's criteria.",
        "status": "ASSIGNED",
        "createdAt": "2026-10-09T10:00:00.000Z",
        "createdBy": "leader-user-id",
        "markdownPath": "/api/agent/v1/tasks/task-id/markdown",
        "paper": {
          "id": "paper-id",
          "title": "Paper title",
          "abstract": "Paper abstract",
          "authors": [{ "name": "Author Name" }],
          "doi": "10.1234/example",
          "year": 2024,
          "journal": "Example Journal",
          "source": "PDF",
          "fullTextStatus": "COMPLETED"
        }
      }
    ],
    "nextCursor": null,
    "hasMore": false
  }
}
```

`project` contains review context once per page. Each item contains the task instructions and a bibliographic summary so the agent does not need one metadata request per task. `paper.authors` may contain strings or objects with a `name` field. `paper.fullTextStatus` reflects the current extraction status; it may be `PENDING`, `PROCESSING`, `COMPLETED`, `PARTIAL`, `FAILED`, or `UNAVAILABLE` depending on the paper record.

Task `status` is `ASSIGNED` until a result is accepted, then `COMPLETED`. A completed task may also contain `completedAt` and `result`.

Continue while `hasMore` is `true`, passing `nextCursor` as `cursor`. Stop when `hasMore` is `false` or `nextCursor` is `null`.

## 3. Retrieve one task

```http
GET /api/agent/v1/tasks/{taskId}
```

This returns `{ "task": ..., "project": ..., "paper": ... }` inside `data`. Use it to refresh an individual task or retrieve its current review context. The task must be assigned to this token's agent and project; otherwise the API returns `404`.

## 4. Retrieve full-text Markdown

```http
GET /api/agent/v1/tasks/{taskId}/markdown
```

On success, the body is the paper's Markdown (`Content-Type: text/markdown; charset=utf-8`). The API checks task ownership and project scope on every request. It does not expose a Cloudinary URL.

| HTTP status | Meaning |
| --- | --- |
| `200` | Markdown is ready; response body is Markdown text |
| `202` | GROBID extraction is pending; response includes `Retry-After: 10` and a JSON status envelope |
| `404` | Task, assigned paper, or PDF does not exist for this token |
| `409` | Full-text Markdown is unavailable or extraction failed |
| `502` | Backend could not retrieve the Markdown asset |

When a response is `202`, wait at least the number of seconds in `Retry-After` before trying again. Do not repeatedly poll faster than that. `PARTIAL` Markdown is available when extraction completed with partial content.

## 5. Submit a review result

```http
POST /api/agent/v1/tasks/{taskId}/result
Content-Type: application/json
```

Request body:

```json
{
  "decision": "INCLUDE",
  "reasoning": "The study matches the population and intervention criteria because ...",
  "data": {
    "population": "...",
    "evidence": ["..."],
    "confidence": 0.91
  }
}
```

`decision` is a required non-empty string (maximum 100 characters). Recommended values are `INCLUDE`, `EXCLUDE`, or `UNCERTAIN`; align them with the project's screening workflow. `reasoning` is required (maximum 16,000 characters) and serves as the agent's review reason/comment. `data` is optional and must be a JSON object. The complete body must not exceed 30 KB.

Successful submission returns HTTP `200`, the updated task, and sets its status to `COMPLETED`. A completed task cannot be submitted again; the API returns `409`.

## 6. Common HTTP errors

| HTTP status | Typical cause |
| --- | --- |
| `400` | Invalid `limit`, cursor, or result body |
| `401` | Missing, malformed, rotated, or inactive token |
| `404` | Task does not exist or is outside the token's agent/project scope |
| `409` | Task already completed or full-text content unavailable |
| `500` | Unexpected backend error; retry with backoff |
| `502` | Backend could not read a paper asset |

## 7. Recommended agent workflow

1. Request a task page and retain `nextCursor` for pagination.
2. Process only tasks with `status: "ASSIGNED"`.
3. Use the list's paper metadata and project criteria to decide whether the task is ready for review.
4. Fetch `markdownPath` when full paper content is needed. Respect `202` and `Retry-After`.
5. Submit one result for each completed task. Treat `409` on submission as a terminal task state and refresh the task if needed.

Swagger UI is available at `/api-docs`; the OpenAPI JSON is at `/api-docs.json`.
