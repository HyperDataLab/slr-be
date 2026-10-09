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

### Development-only compatibility and auth

Development auth and legacy compatibility routes are opt-in. Configure the following only in a local `.env` file:

```dotenv
DEV_AUTH_ENABLED=true
DEV_AUTH_UID=admin_user
DEV_AUTH_EMAIL=admin@slr.local
DEV_AUTH_DISPLAY_NAME=Admin User
DEV_AUTH_ROLE=ADMIN
ENABLE_COMPATIBILITY_ROUTES=true
```

Keep `DEV_AUTH_ENABLED=false` and `ENABLE_COMPATIBILITY_ROUTES=false` in production. The seed command also requires `SEED_ADMIN_PASSWORD` and `SEED_REVIEWER_PASSWORD`.

### Public PDF upload API

Swagger UI is available at `/api-docs` and the OpenAPI document is available at `/api-docs.json`.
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

The backend worker runs when `PDF_PROCESSING_ENABLED=true`. Set `GROBID_URL` to the GROBID server and configure `GROBID_FULLTEXT_TIMEOUT_MS`, `PDF_PROCESSING_CONCURRENCY`, `PDF_PROCESSING_MAX_ATTEMPTS`, and `PDF_PROCESSING_MAX_BYTES` for the deployment. Docker Compose points the backend at its `grobid` service.

Docker Compose clears a host-only `FIRESTORE_EMULATOR_HOST` inherited from `.env`; set `DOCKER_FIRESTORE_EMULATOR_HOST` only when the emulator is reachable from inside the container. The backend also needs Firebase credentials. For a local `service-account.json`, create an ignored `docker-compose.override.yml` with a read-only mount:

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
curl.exe --fail-with-body -F "input=@SLR_AFL_PRISMA.pdf;type=application/pdf" -F "consolidateHeader=0" -F "consolidateCitations=0" http://localhost:8070/api/processFulltextDocument -o grobid-test.tei.xml
```

To check the backend pipeline result, request `GET /api/projects/:projectId/papers/:paperId` with a Firebase bearer token after upload. Read `pdf.processingStatus`, `pdf.fullText.status`, and the current `metadataFile.url`. Upload responses are asynchronous and their initial Markdown URL contains metadata only.

Firestore paper documents keep workflow state and asset references. New paper documents do not store bibliographic fields such as title, abstract, authors, DOI, year, or journal. Read endpoints load these fields from Cloudinary Markdown and retain the existing API response shape. Unmigrated paper documents without a Markdown reference remain readable from Firestore. Paper lists only fetch Markdown for the current page unless a metadata search or filter requires scanning the project; the server caches downloaded Markdown for ten minutes. The UI loads PDF from its Cloudinary URL only when the full-text viewer is opened.

Legacy papers can be counted with `npm run migrate:paper-assets`. Run `npm run migrate:paper-assets -- --apply` to upload their assets and remove bibliographic fields from Firestore. The migration leaves old PDF copies in their former storage for a separate cleanup after verification. Papers whose old PDF cannot be read are reported and left unchanged.

To queue existing Cloudinary PDFs whose Markdown still lacks full text, preview with `npm run migrate:paper-assets -- --backfill-fulltext`, then run `npm run migrate:paper-assets -- --apply --backfill-fulltext`. These commands do not delete the source PDFs.

## Running Locally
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
