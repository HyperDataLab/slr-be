# Systematic Literature Review System Backend

A fully redesigned, Firebase-native backend for the Systematic Literature Review (SLR) system. 
Replaces the old C#/ASP.NET Core/EF Core monolithic architecture with a lightweight Node.js/TypeScript/Express/Firestore setup.

## Features & Philosophy
- **Firebase-Native NoSQL:** Optimized for Cloud Firestore with high read-efficiency and minimal nesting.
- **Stateless & Scalable:** Driven by Express.js and Firebase Admin SDK.
- **Schema Validation:** Strong compile-time and run-time validation using Zod.
- **RBAC (Role Based Access Control):** Managed via Firebase custom claims and project-level members collections.
- **Live PRISMA Calculation:** Instant PRISMA flowchart calculation using native Firestore `count()` aggregations.
- **AI & PDF Processing Ready:** Integrated providers for Semantic Scholar, GROBID, and AI (Gemini).

## Open-Science MCP

The local SLR MCP adapter and `/slr` Open-Science skill are maintained in the sibling folder [slr_skill_open_science](../slr_skill_open_science/README.md). The adapter exposes five screening tools plus six Phase-2 extraction tools. Extraction submissions create isolated proposals; human promotion is required before canonical reviewer or consensus records change.

## Project Structure
\`\`\`
backend/
├── src/
│   ├── config/             # Environment, Firebase Admin, Logger
│   ├── middleware/         # Auth, Role RBAC, Zod Validation, Errors
│   ├── modules/            # Domain-driven feature modules (projects, screening, etc.)
│   ├── shared/             # Errors, Types, Constants
│   ├── app.ts              # Express App setup
│   ├── routes.ts           # Master Router
│   └── server.ts           # Entry point
├── docs/                   # Migration, Domain Model, API Design, and Analysis
├── firestore.rules         # Security rules for Firestore
├── firestore.indexes.json  # Required compound indexes for Firestore queries
├── storage.rules           # Security rules for Firebase Storage
└── package.json            # Node.js dependencies
\`\`\`

## Installation

### Prerequisites
- Node.js 18+ (Node 22 recommended)
- Firebase Project setup
- Firebase Emulator Suite (optional but highly recommended for local development)

### Setup
1. Clone the repository and navigate to `backend/`.
2. Install dependencies:
   \`\`\`bash
   npm install
   \`\`\`
3. Create your environment file:
   \`\`\`bash
   cp .env.example .env
   \`\`\`
4. Provide your Firebase Service Account JSON values inside the `.env` file (or use Emulator variables).

### Logging

The backend uses the shared Pino logger. In development, logs are pretty printed
with readable timestamps, levels, and module context. Production writes
structured JSON to stdout for Docker and log collectors. Configure the level and
format with `LOG_LEVEL` (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, or
`silent`) and `LOG_PRETTY` (`true` or `false`). Defaults are `debug` plus pretty
output in development, and `info` plus JSON in production. Tests default to
silent logging.

Use a module child logger for new code:

```typescript
import { createLogger } from './config/logger.js';

const logger = createLogger('AUTH');
logger.info({ userId }, 'User authenticated');
logger.error({ err: error }, 'Authentication failed');
```

The Express request logger assigns or accepts a UUID request ID, returns it in
the `X-Request-Id` response header, and writes one completion log with method,
path, status, and duration. It omits query strings, headers, and request bodies;
the shared logger also redacts common credential fields.

### Development-only compatibility and auth

Development auth and legacy compatibility routes are opt-in. Configure the following only in a local `.env` file:

```dotenv
DEV_AUTH_ENABLED=true
DEV_AUTH_UID=admin_user
DEV_AUTH_EMAIL=admin@slr.local
DEV_AUTH_DISPLAY_NAME=Admin User
DEV_AUTH_ROLE=ADMIN
```

Keep `DEV_AUTH_ENABLED=false` in production. The seed command also requires `SEED_ADMIN_PASSWORD` and `SEED_REVIEWER_PASSWORD`.

### Public PDF upload API

Swagger UI is available at `/api-docs` and the OpenAPI document is available at `/api-docs.json`.
The partner-facing Research Repository API has a separate Swagger UI at
`/repository-api-docs` and OpenAPI document at `/repository-api-docs.json`.
Use a repository client key in `X-API-Key`; available operations depend on the
key's scopes and project access list.

### Paper Fetcher analysis ingest

The Paper Fetcher sender uploads its PDF through the public paper upload API,
then posts the completed run to
`POST /api/public/projects/{projectId}/analysis-runs` as multipart fields
`analysis` (`.json`) and `fullTextMapping` (`.json`), plus `doi` and `metadata`.
The mapping keeps the original text, sections, paragraphs, offsets, page spans,
and extraction metadata together as one checksummed artifact linked to that
run's source PDF. The analysis artifact retains the run's prompt/model
provenance, validation, propositions, relations, AIF graph, and review history.

The ingest endpoint requires the same `X-API-Key` configured for public upload,
and the target project must be listed in `PUBLIC_ANALYSIS_PROJECT_IDS`. A
Paper Fetcher client also needs a stable `Idempotency-Key`; retries of the same
analysis and mapping are deduplicated. Completed analysis runs and their
artifacts are readable by third parties through Repository API analysis-run
and artifact endpoints, subject to each repository key's scopes and access.
Third parties can list stored papers with `GET /api/public/v1/repository/works`
and fetch the latest complete analysis JSON directly, without the standard
response envelope, from `GET /api/public/v1/repository/works/{workId}/analysis`.
To import from Paper Fetcher without a project, provision a Repository API
client with `repository:write` and call
`POST /api/public/v1/repository/works/import` with `Idempotency-Key`, multipart
`metadata` (JSON string), and `pdf`; include `analysis` and `fullTextMapping`
together when a completed analysis is available. The new Work is system-wide
and visible to authorized Repository readers. Existing restricted Works remain
restricted. Project uploads continue through the public project upload API.
Paper Fetcher exposes this as the **Shared Research Repository (no project)**
destination in its upload dialog and uses one API client key for both upload
destinations. A global administrator grants `project:read` to list projects,
`project:write` plus allowed project IDs to upload project PDFs, `analysis:write`
to sync project analysis, and `repository:write` to import into the shared
repository. Read permissions such as `repository:read`, `analysis:read`, and
`artifacts:download` can be added to the same client as needed. Paper Fetcher
stores the one value as `SLR_API_KEY`; the legacy `PUBLIC_UPLOAD_API_KEY`
continues to work for existing integrations.
To upload directly from Swagger, open `POST /api/public/papers/upload-pdf`, click
`Try it out`, enter `projectId`, choose the PDF in the `file` field, and click
`Execute`. Use the `Authorize` button first and enter the value of
`PUBLIC_UPLOAD_API_KEY` as `X-API-Key`.

Authenticated PDF upload endpoints are also documented with their multipart
fields. Use `Authorize` with a Firebase bearer token before executing them.

### Create a project from an OSF registration file

Use `POST /api/projects/from-osf-file` to create a project from an OSF
Generalized Systematic Review Registration exported as Markdown or text.
The importer reads:

- `GSRRF-1 Title` as the project title
- `GSRRF-3 Subjects` as the research domain
- `GSRRF-10 Background` as the project description

It also scans and stores all GSRRF sections in the project's protocol,
including review stages, primary and secondary research questions, inclusion
and exclusion criteria, extraction entities, search databases, and quality
assessment criteria. The import response includes a scan summary so future OSF
files can be checked consistently before their data is used.

In Swagger, authorize with a Firebase bearer token, click `Try it out`, choose
the OSF `.md`, `.markdown`, or `.txt` file, and click `Execute`.

Third-party systems can upload a PDF without using the web UI through:

```text
POST /api/public/papers/upload-pdf
```

Required request headers and multipart fields:

- `X-API-Key`: value configured in `PUBLIC_UPLOAD_API_KEY`
- `file`: PDF file, maximum 10 MB
- `projectId`: target project ID

Example:

```bash
curl -X POST https://your-api-host/api/public/papers/upload-pdf \
  -H "X-API-Key: your-configured-token" \
  -F "projectId=your-project-id" \
  -F "file=@paper.pdf"
```

The endpoint creates the paper, stores the PDF and initial Markdown metadata on Cloudinary, and queues GROBID full-text extraction. The import response includes a processing ticket. The worker replaces the paper's Markdown asset reference after extraction succeeds.

### Paper files and metadata

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` for paper creation and PDF upload. New paper assets use the same UTC upload timestamp and basename:

Cloudinary Free environments may block PDF delivery until **Allow delivery of PDF and ZIP files** is enabled in Security settings; see [Cloudinary's PDF delivery documentation](https://cloudinary.com/documentation/ts_how_to_upload_manage_and_deliver_pdf_files).

```text
[<projectId>][<original-file-name-without-extension>][<YYYYMMDDTHHmmssSSSZ>].pdf
[<projectId>][<original-file-name-without-extension>][<YYYYMMDDTHHmmssSSSZ>].md
```

The filename is normalized to URL-safe ASCII. Papers imported from DOI, RIS, BibTeX, or manual entry have an `.md` file named from the paper title; they receive a matched PDF and new Markdown file when a PDF is attached. The initial Markdown contains a JSON metadata block followed by readable title, author, and abstract sections. After GROBID finishes, the worker publishes an immutable `__fulltext_<claim-token>.md` asset with structured body sections, lists, figures, tables, back matter, and references, then changes `metadataFile` to that asset. The original metadata asset is removed after the pointer changes.

The paper's `pdf.processingStatus` moves through `PENDING`, `PROCESSING`, and `COMPLETED` or `FAILED`. `pdf.fullText.status` is `COMPLETED` when GROBID returns body text and `PARTIAL` when it returns only metadata or references. Clients should use `metadataFile.url` from a fresh paper response after processing; the URL returned by the upload response points to the initial metadata-only Markdown. A failed extraction can be retried with `POST /api/paper-fulltext/:paperId/extract-metadata` and a JSON body containing `projectId`.

For a stable link, authenticated project members can request `GET /api/projects/:projectId/papers/:paperId/fulltext-markdown`. It returns HTTP 202 with `Retry-After: 10` while extraction runs, HTTP 409 if extraction failed or the paper only has legacy metadata, and HTTP 303 to the current Cloudinary Markdown when GROBID finishes. This endpoint reads the latest Firestore asset pointer on every request, so clients do not need to retain the provisional Cloudinary URL from upload.

The backend worker runs when `PDF_PROCESSING_ENABLED=true`. Set `GROBID_URL` to the GROBID server and configure `GROBID_FULLTEXT_TIMEOUT_MS`, `PDF_PROCESSING_CONCURRENCY`, `PDF_PROCESSING_MAX_ATTEMPTS`, and `PDF_PROCESSING_MAX_BYTES` for the deployment. Docker Compose points the backend at its `grobid` service and Redis at `redis://redis:6379` on the internal Compose network; the Redis port is bound to host loopback only.

For server deployment using the published image, copy `.env.docker.example` to `.env`, fill in the Firebase and service credentials, then run `docker compose -f docker-compose.production.yml up -d`. This starts Redis and GROBID; the backend connects to Redis at `redis://redis:6379` over the private Compose network and connects Firebase Admin to the configured Firebase project. The default `docker compose up -d --build` remains available for building from source. Firestore Emulator is opt-in: set `DOCKER_FIRESTORE_EMULATOR_HOST=firebase-emulator:18080` in `.env` and start with `docker compose --profile emulator up -d --build`. Keep that variable empty on the server. The backend also needs Firebase credentials. For a local `service-account.json`, create an ignored `docker-compose.override.yml` with a read-only mount:

```yaml
services:
  slr-backend:
    volumes:
      - ./service-account.json:/app/service-account.json:ro
```

Deployments that supply `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` through their environment do not need this mount. After extraction completes, fetch the paper again and use its current `metadataFile.url`; the URL returned immediately after upload points to the initial metadata-only file.

To smoke test a running GROBID instance with a local text PDF, run `node --import tsx scripts/smoke-grobid-fulltext.mjs path/to/paper.pdf`. The script calls GROBID through the same service as the worker, parses TEI, renders Markdown, and reports extraction counts without uploading to Cloudinary.

For a direct local HTTP check, use `GET http://localhost:8070/api/isalive` and `POST http://localhost:8070/api/processFulltextDocument` with multipart field `input` containing the PDF. For example, from PowerShell in the backend directory:

```powershell
curl.exe http://localhost:8070/api/isalive
curl.exe --fail-with-body -F "input=@path/to/paper.pdf;type=application/pdf" -F "consolidateHeader=0" -F "consolidateCitations=0" http://localhost:8070/api/processFulltextDocument -o grobid-test.tei.xml
```

To check the backend pipeline result, request `GET /api/projects/:projectId/papers/:paperId` with a Firebase bearer token after upload. Read `pdf.processingStatus`, `pdf.fullText.status`, and the current `metadataFile.url`. Upload responses are asynchronous and their initial Markdown URL contains metadata only.

Firestore paper documents keep workflow state and asset references. New paper documents do not store bibliographic fields such as title, abstract, authors, DOI, year, or journal. Read endpoints load these fields from Cloudinary Markdown and retain the existing API response shape. Unmigrated paper documents without a Markdown reference remain readable from Firestore. Paper lists only fetch Markdown for the current page unless a metadata search or filter requires scanning the project; the server caches downloaded Markdown for ten minutes. The UI loads PDF from its Cloudinary URL only when the full-text viewer is opened.

Legacy papers can be counted with `npm run migrate:paper-assets`. Run `npm run migrate:paper-assets -- --apply` to upload their assets and remove bibliographic fields from Firestore. The migration leaves old PDF copies in their former storage for a separate cleanup after verification. Papers whose old PDF cannot be read are reported and left unchanged.

To queue existing Cloudinary PDFs whose Markdown still lacks full text, preview with `npm run migrate:paper-assets -- --backfill-fulltext`, then run `npm run migrate:paper-assets -- --apply --backfill-fulltext`. These commands do not delete the source PDFs.

## Running Locally

### External AI agent access

See [`docs/AI_AGENT_TASK_API_CONTRACT.md`](docs/AI_AGENT_TASK_API_CONTRACT.md) for the complete external-agent contract, response examples, pagination, Markdown polling, and result submission.

Global admins maintain the provider catalog (for example, Claude and ChatGPT) in **Admin → AI Agents**. A Human Reviewer connects a catalog agent from the reviewer's **AI Review** workspace and assigns only papers already assigned to that reviewer. The resulting token is scoped to one agent, project, and reviewer workspace. Project Leaders can monitor task progress and separately provision the `extraction:leader` capability for consensus proposals. The server stores a SHA-256 hash for authentication and an AES-256-GCM encrypted copy for retrieval in `agents/{agentId}/projectAccess/{accessId}`.

Set `AGENT_TOKEN_ENCRYPTION_KEY` in the backend `.env` before connecting agents to projects or rotating project tokens. Generate a stable 32-byte base64url key with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Keep the same key across backend restarts and deployments, and back it up securely. If the key changes, reviewer token access can repair the reviewer-scoped ciphertext by issuing a new token; the old token is immediately invalidated. Other access records still require the original key or an explicit reprovision/rotation. Docker Compose passes the key from `.env` through `env_file`.

Legacy `slra_` tokens created for agents before project scoping no longer authenticate. Existing tasks without `taskKind` require the explicit bounded migration at `POST /api/admin/agents/:agentId/migrate-task-kinds`; only unambiguous legacy screening tasks are backfilled, while ambiguous tasks are reported as rejected. Requests never default a missing task kind.

Global admin endpoints require a Firebase token with the global `ADMIN` role:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/admin/agents` | List agents without secrets |
| `POST /api/admin/agents` | Create an agent with `{ "name": "...", "description": "..." }` |
| `PATCH /api/admin/agents/:agentId` | Change `name`, `description`, or `isActive` |
| `POST /api/admin/agents/:agentId/migrate-task-kinds` | Explicitly backfill unambiguous legacy screening tasks and report migrated/rejected counts |

Reviewer workspace endpoints require a Firebase token and the project `REVIEWER` role:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/projects/:projectId/ai-review/agents` | List catalog agents and this reviewer's connections |
| `POST /api/projects/:projectId/ai-review/agents` | Connect an agent and return a reviewer-scoped token |
| `POST /api/projects/:projectId/ai-review/agents/:agentId/tasks` | Create a screening or extraction task; extraction requires `taskKind: "extraction"` |
| `GET /api/projects/:projectId/ai-review/agents/:agentId/tasks` | List this reviewer's tasks |
| `POST /api/projects/:projectId/agents/:agentId/leader-access` | Provision the separate project-scoped `extraction:leader` capability |
| `POST /api/projects/:projectId/agents/:agentId/leader-tasks` | Create a server-owned leader extraction task |

External agents send `Authorization: Bearer <project-access-token>`:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/agent/v1/tasks?limit=25&cursor=...` | Paginated tasks with paper metadata and shared project review criteria in the same response |
| `GET /api/agent/v1/tasks/:taskId` | Reload one task with paper metadata and project criteria |
| `GET /api/agent/v1/tasks/:taskId/markdown` | Full-text Markdown through the backend; `202` while processing, `409` if unavailable |
| `POST /api/agent/v1/tasks/:taskId/result` | Submit `{ "decision": "INCLUDE", "reasoning": "...", "data": {} }` and complete the task |

Extraction tasks use `GET /api/agent/v1/extraction/tasks/:taskId/context`, `GET /api/agent/v1/extraction/tasks/:taskId/fulltext`, `PUT .../draft`, and `POST .../check` before the confirmation-gated `submit-challenge`/`submit` pair. The draft is isolated by task, agent, and reviewer; the check must be `PASS` or `WARN` for submission, and every proposal remains `PENDING_HUMAN_PROMOTION`. Template version, source asset/revision/hash, evidence offsets/quotes, and the canonical base version are revalidated at submission. Leader consensus uses the separate `extraction:leader` capability and creates a proposal; `finalize_extraction_consensus` does not itself finalize canonical consensus.

For example:

```bash
curl -H "Authorization: Bearer $AGENT_TOKEN" "https://your-api-host/api/agent/v1/tasks?limit=25"
curl -H "Authorization: Bearer $AGENT_TOKEN" https://your-api-host/api/agent/v1/tasks/TASK_ID/markdown
```

The task list keeps project criteria at `data.project` once per page and returns each assigned paper's title, abstract, authors, DOI, year, journal, source, and full-text status at `data.items[].paper`. Each task includes an explicit `taskKind`; screening endpoints reject extraction tasks, and extraction agents must use the Phase-2 endpoints above. The list does not inline full-text Markdown; fetch that endpoint only for papers the agent is ready to review. Use `data.nextCursor` as the next request's `cursor` and stop when `data.hasMore` is false.

The agent Markdown endpoint checks the assignment and token project on every call and does not return Cloudinary URLs. For completed GROBID extraction it returns the current Markdown asset, including `PARTIAL` extraction when only metadata and references were available. Project settings list the agent's submitted decision and reasoning. Task assignments remain in `agents/{agentId}/tasks/{taskId}` and do not affect the human review assignment model.
**To run in development mode (with hot reload):**
\`\`\`bash
npm run dev
\`\`\`

**To build and run in production:**
\`\`\`bash
npm run build
npm start
\`\`\`

**To type-check:**
\`\`\`bash
npm run typecheck
\`\`\`

## Paper discovery and import

The current frontend paper-import dialog uses these authenticated endpoints:

- `GET /api/works` — search Crossref works.
- `GET /api/works/{doi}` — fetch DOI metadata. Crossref is tried first, with OpenAlex as a fallback for DOI records such as arXiv identifiers.
- `POST /api/papers/import/doi` — import one DOI into a project; body: `{ doi, projectId, searchSourceId? }`.
- `POST /api/papers/import/cross-ref` — search Crossref and import the first matching work into a project.

Import endpoints require at least the `REVIEWER` project role. Configure `CROSSREF_BASE_URL` and `OPENALEX_BASE_URL` in `.env` when using non-default API gateways.

## Architecture & Migration
Read the documentation in the `/docs` folder for detailed analysis of how the old relational architecture maps to the new NoSQL workflow.
- `docs/OLD_SYSTEM_ANALYSIS.md`
- `docs/MIGRATION_MAPPING.md`
- `docs/DOMAIN_MODEL.md`
- `docs/FIRESTORE_DATA_MODEL.md`
- `docs/API_DESIGN.md`
- `docs/SECURITY_MODEL.md`
