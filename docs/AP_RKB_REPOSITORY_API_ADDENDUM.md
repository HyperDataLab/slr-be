# AP-RKB Repository API Addendum

This addendum documents the partner-facing additions to `/api/public/v1/repository`.
All routes require `X-API-Key`; repository data routes require `repository:read`.

## Rights and license

`GET /works/:workId`, `GET /works`, and `POST /works/batch` return `rights` alongside metadata. License values are normalized to a CC identifier when recognized. The source URL and source provider are retained. `textMiningAllowed` and `displayAllowed` remain `null` unless an explicit SLR policy or agreement sets them. Open Access status alone is not treated as permission to mine or display text.

Search accepts `license` and `textMiningAllowed`. These are exact matches; unknown rights do not match either `true` or `false`.

## Taxonomy and work classification

`GET /taxonomy` returns cached taxonomy nodes plus `taxonomyVersion`, `synchronizedAt`, `isSynchronized`, and `nodeCount`. The existing `POST /taxonomy/sync` starts a full OpenAlex taxonomy synchronization and `GET /taxonomy/sync` returns its current process state.

Each enriched work classification includes canonical OpenAlex IDs at all available levels, a primary topic, topic labels and scores where OpenAlex provides them, and the taxonomy version. Search taxonomy filters are combined with AND semantics. Existing works are enriched on metadata detail lookup; a taxonomy catalogue sync does not itself backfill every work.

## Metadata additions

Canonical metadata now supports structured venue details (`venueMetadata`), article genre, language source/confidence, split author and indexed keyword arrays, author count, and per-author affiliation IDs/country where available. OpenAlex source topics are exposed as `venueMetadata.subjectCategories` with `system: "OPENALEX_TOPICS"`; they are not represented as ASJC or Web of Science classifications.

Provider data can be missing. The API does not invent a language, article genre, ISSN print/electronic assignment, or permission value when no source supports it. Use facets to discover values actually present.

## Efficient synchronization and discovery

### `POST /works/batch`

```json
{
  "workIds": ["work_abc123", "work_def456"],
  "includeArtifacts": true,
  "enrichMetadata": false
}
```

Accepts 1–100 IDs. Returns the same metadata, identifiers, classification, rights, availability, provenance, timestamps, and optionally up to 100 readable READY artifact manifests per accessible work. Set `enrichMetadata: true` to fill missing metadata through the existing Crossref/OpenAlex enrichment path; this is limited to 10 IDs per request and honors the enrichment cooldown. Unknown or inaccessible IDs return a per-item `WORK_NOT_FOUND` result to avoid exposing resource existence. Artifact bytes are still downloaded through the artifact download endpoint.

### `GET /works/facets`

Supports the Work search filters plus `fields`, a comma-separated selection from `language,publicationType,articleGenre,fieldId,subfieldId,domainId,license,oaStatus,textMiningAllowed`. It returns count buckets for the selected fields, together with `scanned`, `truncated`, and filter semantics. Facet counts are limited to accessible works and may be truncated at the repository scan budget. `limit` caps bucket values per field, not the work scan budget.

### `GET /changes?since=<ISO-8601>&limit=50&cursor=...`

Returns readable works whose `updatedAt` is on or after `since`, ordered by `updatedAt` and document ID. The cursor is bound to `since`. This is an update feed, not a complete event log: deleted-work tombstones are not currently stored, and therefore `deletionsSupported` is `false`.

`GET /works` also accepts `updatedSince`, `articleGenre`, `license`, and `textMiningAllowed`. Existing query filters are combined with AND; string fields match exactly except `q` and `journal`, which are substring searches.

Invalid search and change cursors return HTTP 400 with `INVALID_CURSOR`.

## Structured full-text sections

New `STRUCTURED_SECTIONS` artifacts remain backward-compatible with `structured-sections.v1` and add optional section type/heuristic confidence, parent section ID, sentence offsets, numeric bracket-citation offsets, abstract section labels, separate figure/table captions and footnotes, and extraction metadata. `qualityScore` measures heading/paragraph alignment to Markdown, not semantic correctness. `pageCount` is based on GROBID page-break markers and may be null. Citation IDs are populated only when a numeric bracket marker can be matched to an identified TEI reference.

The API only exposes these additions for artifacts produced after the updated builder runs. Existing artifacts need the existing structured-section backfill process to be regenerated.

## Open limitations

- Historical taxonomy and metadata coverage requires explicit sync/backfill; route availability is not evidence that production data is complete.
- OpenAlex/Crossref may not provide a usable license or full-text version for every work.
- SLR must set text-mining and display policy from its agreements; this API does not grant those rights.
- This feed has no deletion events or webhook delivery.
- Batch reduces metadata/artifact-manifest calls, but artifact contents remain separate downloads.
