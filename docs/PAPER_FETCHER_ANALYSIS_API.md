# Paper Fetcher Analysis Intake API

## Contract verified against the Paper Fetcher source

`GET /api/analysis/draft/{doi:path}` returns an outer `{ "analysis": ... }` object. Its analysis record contains `doi`, status/provider/model and `draft`; the decoded `draft` has the ten string fields `summary`, `objective`, `methodology`, `population_or_data`, `intervention_or_topic`, `outcomes`, `key_findings`, `limitations`, `conclusion`, and `review_relevance`.

The attached `argumentation` record contains the Fetcher run ID, prompt versions, document metadata, validation, sections, propositions, relations, `graph: { nodes, edges, version }`, reviews, and `analysis_payload`. The latter has `schema_version`, `argument_card_schema_version`, `evidence_ledger`, `claim_register`, `arguments` (Toulmin components), `quality_assessments`, `reviewer_questions`, provenance, review history, and stale-data state. The Fetcher currently does not emit a separate field named `IMRaD`; the `draft` fields provide a research-summary view. The complete source object is retained unchanged, including fields added by later Fetcher versions.

The compatibility schema is `src/modules/paper-analysis/paper-fetcher-analysis.schema.json`. Runtime Zod validation enforces the observed envelope and required graph/payload fields while permitting additive nested properties.

Schema versions are registered in `analysis-schema-registry.ts` (schema + simulated sample per version) and served read-only at `/api/public/v1/repository/analysis-schemas`. A run's `schemaVersion` is derived from `analysis_payload.schema_version` when the run is created (`1` → `paper-fetcher-analysis.v1`). A payload with an unregistered version is still accepted and stored unchanged; the run is flagged `schemaSupport: "UNKNOWN"`. Reads re-derive the version from `provenance.sourceSchemaVersion`, so runs stored earlier need no migration.

## Routes

All routes require `X-API-Key`. The analysis API additionally requires the project ID in `PUBLIC_ANALYSIS_PROJECT_IDS` (comma-separated). A process-local limit allows 120 requests/minute per project, client IP and API key digest.

### Create a run

`POST /api/public/projects/{projectId}/analysis-runs` accepts `paperId` in the form body or DOI plus metadata. For callers that already know the paper ID, `POST /api/public/projects/{projectId}/papers/{paperId}/analysis-runs` is an equivalent path-scoped alias.

Content type is `multipart/form-data`:

| Field | Required | Description |
|---|---:|---|
| `paperId` | Conditional | Existing paper in this project. |
| `doi` | Conditional | DOI from the Fetcher payload; required to find/create when no paperId is supplied. |
| `metadata` | For metadata enrichment | JSON object with `title` and optional abstract/authors/year/journal, OpenAlex `openAlexId`, and `classification`. Classification accepts `primaryTopicId`, `topicIds`, `subfieldIds`, `fieldIds`, `domainIds`, and optional `taxonomyVersion`; it is merged into the Work classification used by existing Repository filters. |
| `analysis` | Yes | Fetcher response JSON file (`.json`, max 10 MiB). |
| `fullTextMarkdown` | One full-text artifact required | Extracted Markdown (`.md`, max 15 MiB); provide this or `fullTextMapping`. |
| `fullTextMapping` | One full-text artifact required | Validated Fetcher full-text mapping JSON (`.json`, max 25 MiB); provide this or `fullTextMarkdown`. |
| `pdf` | When paper has no saved PDF | Source PDF (max 50 MiB, PDF signature validation). If omitted, the existing PDF is linked. |

Every create call requires an `Idempotency-Key` header (1–200 characters). DOI resolution prefers the canonical `researchIdentifiers` map and the Work-linked project paper, then checks inline/legacy Markdown metadata. A matching DOI reuses the existing project membership. A title mismatch, conflicting paperId/DOI, duplicate DOI membership, or a different already-saved PDF returns a conflict; the endpoint never identifies a paper from its filename.

Example response:

```json
{
  "isSuccess": true,
  "data": {
    "runId": "analysis_<idempotency-digest>",
    "projectId": "project-id",
    "paperId": "paper-id",
    "workId": "work-id",
    "status": "READY",
    "reviewStatus": "NEEDS_HUMAN_REVIEW",
    "schemaVersion": "paper-fetcher-analysis.v1",
    "source": "SLR_PAPER_FETCHER",
    "artifacts": {},
    "artifactUrls": {
      "analysisJson": "/api/public/projects/.../analysis-runs/.../artifacts/analysis-json",
      "fullTextMarkdown": "/api/public/projects/.../analysis-runs/.../artifacts/fulltext-markdown",
      "fullTextMapping": "/api/public/projects/.../analysis-runs/.../artifacts/fulltext-mapping",
      "sourcePdf": "/api/public/projects/.../analysis-runs/.../artifacts/source-pdf"
    }
  },
  "errors": null
}
```

The source JSON and Fetcher Markdown are immutable per run in authenticated Cloudinary storage. A new PDF is registered through the existing Work artifact registry; a saved PDF is referenced by artifact ID. The run manifest is stored at `projects/{projectId}/papers/{paperId}/analysisRuns/{runId}`. Idempotency records live at `projects/{projectId}/analysisIdempotency/{sha256(idempotencyKey)}`. Neither SLR extraction consensus nor screening decisions are changed.

### Read

```text
GET /api/public/projects/{projectId}/papers/{paperId}/analysis-runs
GET /api/public/projects/{projectId}/papers/{paperId}/analysis-runs/{runId}
GET /api/public/projects/{projectId}/papers/{paperId}/analysis-runs/{runId}/artifacts/{analysis-json|fulltext-markdown|fulltext-mapping|source-pdf}
```

Artifact GETs proxy bytes only for READY runs and set private/no-store caching. `analysis-json`, `fulltext-markdown`, and `fulltext-mapping` resolve via the run manifest. `source-pdf` resolves only through the paper's saved PDF pointer.

## Lifecycle and failure handling

Runs use `RECEIVING → VALIDATING → READY` or `FAILED`. Cloudinary objects are uploaded as authenticated, versioned Work artifacts under `repository/works/{workId}/processing/{runId}/`. The artifact registry stores exact public ID, provider/type, MIME, byte size, SHA-256, version, project access policy, processing run, and PDF source lineage. The run becomes READY only after both analysis artifacts register and any required PDF processing ticket is durably queued. Failed partial uploads keep the run FAILED and the idempotency record permits retry with the same key and same bytes; deterministic IDs allow retry to replace only unready Cloudinary objects. No cleanup deletes published assets.

The JSON payload is untrusted draft material. Its review status is always `NEEDS_HUMAN_REVIEW`; this API does not promote Paper Fetcher decisions into SLR reviewer or consensus records.

## Frontend integration

The API now exposes list, manifest and artifact download routes, but no paper page UI was changed. A paper page can list `READY` runs, show `reviewStatus`, and use `artifactUrls` to open/download the JSON, Markdown and PDF. To render IMRaD/AIF/Toulmin interactively, frontend work is still required; the stored JSON retains the Fetcher's exact current payload shape.
