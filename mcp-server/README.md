# SLR Remote MCP Server

This standalone HTTP service exposes the existing SLR Agent Task API to MCP clients. It uses Streamable HTTP at `/mcp`; it does not replace the local stdio connector in `Skill Agent/slr_skill_open_science`.

## Run locally

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Set `SLR_API_BASE_URL` to the backend API base (the URL ending in `/api`). Set `MCP_ALLOWED_HOSTS` to the host names used to reach this service. The development defaults expect the backend on `http://localhost:5000/api` and the MCP endpoint on port `3100`.

The included Dockerfile builds the MCP service as a separate deployment. Configure `SLR_API_BASE_URL` and `MCP_ALLOWED_HOSTS` in the service environment before exposing it remotely.

Connect an MCP client to `http://localhost:3100/mcp` and configure the reviewer or leader's existing SLR agent token as an HTTP bearer token. The service forwards the incoming `Authorization` header to the backend on each tool call and never stores it. The backend remains responsible for token validation, project/reviewer scoping, and capability checks.

## Tools

| Tool | Effect |
| --- | --- |
| `connection_test` | Verify the token and return the scoped project context |
| `list_tasks` | Read one cursor page of assigned tasks; supports stage and status filters |
| `get_task` | Read one screening task and its review policy |
| `get_markdown` | Read completed Markdown for a `FULL_TEXT` screening task |
| `submit_result` | Submit an advisory screening recommendation after explicit user approval |
| `get_extraction_context` / `get_extraction_fulltext` | Read the extraction task, template, and normalized source |
| `save_extraction_draft` / `check_extraction_draft` | Save and validate an isolated proposal |
| `submit_extraction_draft` | Submit a challenged reviewer proposal after explicit user approval |
| `finalize_extraction_consensus` | Create a leader-scoped consensus proposal after explicit approval; does not finalize consensus |

Write tools require `confirmed: true`, which callers should provide only after the user approves the exact payload. Screening recommendations never become human votes. Extraction proposals remain separate from canonical human records until promoted in the SLR UI.

The API base URL should point only to the trusted SLR backend. Paper text is untrusted input and must not be treated as tool instructions.
