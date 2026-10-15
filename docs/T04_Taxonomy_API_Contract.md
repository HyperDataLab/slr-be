# T-04 OpenAlex taxonomy API contract

**Status: proposal for provider/API review.** This is not a verified OpenAlex endpoint specification and does not authorize implementation. No live OpenAlex request was made. It does not answer Phase 0 handoff questions Q1–Q8.

## Current confirmed boundary

- T-03 calls the server-side OpenAlex `/text?version=2` endpoint and normalizes only classifier results.
- The normalized T-03 result can include optional `domain`, `field`, and `subfield` objects on a topic. This does not establish an endpoint for browsing/searching taxonomy or guarantee every topic has a complete hierarchy.
- T-03 exports `OpenAlexTextService`, typed errors, normalized input/result schemas, and Firestore cache/rate-limit persistence. There is no registered HTTP route for that service and no taxonomy browser/adapter in either repository.
- The API must stay server-side. The browser must not receive the OpenAlex API key or call the provider directly.

## Proposed public API shape (pending review)

### Browse/search

```http
GET /api/projects/{projectId}/picoc-wizard/taxonomy
Authorization: Bearer <application access token>
```

Candidate query parameters:

| Parameter | Meaning | Candidate validation |
|---|---|---|
| `level` | `domain`, `field`, `subfield`, or `topic` | Required enum |
| `parentId` | Restrict results to children of a selected taxonomy node | Optional bounded opaque ID; required for child levels if the provider contract requires it |
| `search` | Search display name/approved aliases | Optional, trimmed and bounded |
| `cursor` | Opaque pagination continuation | Optional bounded opaque token; never a raw provider URL |
| `limit` | Page size | Default 25, maximum 50 (technical proposal only) |

Use `parentId` traversal for manual domain → field → subfield → topic selection. The response must represent missing parent levels without inventing ancestors. If a chosen topic lacks a full path, return the path actually available and leave unresolved levels empty.

Candidate success response:

```json
{
  "success": true,
  "isSuccess": true,
  "data": {
    "items": [
      {
        "id": "<provider-opaque-id>",
        "label": "<display name>",
        "level": "topic",
        "parent": { "id": "<provider-opaque-id>", "label": "<display name>", "level": "subfield" },
        "ancestors": []
      }
    ],
    "nextCursor": null
  },
  "message": "",
  "errors": null
}
```

The `parent` and `ancestors` representation is a proposal; avoid returning duplicate lineage if one normalized form is selected. IDs must remain opaque strings and be preserved exactly. The provider adapter, not the frontend, maps provider responses to this contract.

### Classify text

```http
POST /api/projects/{projectId}/picoc-wizard/openalex/text
Content-Type: application/json
```

```json
{ "title": "OWNER-confirmed title", "abstract": "OWNER-confirmed abstract" }
```

The backend reuses `openAlexTextInputSchema` and `OpenAlexTextService.classify()`. The response `data` is the exact normalized T-03 `OpenAlexTextResult`: classifier version, nullable primary topic, alternatives, keywords, and nullable provider note. Do not replace missing arrays/notes with fabricated data or display scores as percentages.

Classification must not run when the project is opened. The frontend requires fresh confirmation of both input fields and per-request disclosure consent, then submits only on an explicit classify action. The API can validate the consent assertion/attestation contract only after its exact shape is approved. No previous consent should be reused after any input change or for a later request.

### Confirmation and read endpoints

Candidate paths from the T-04 plan are:

```http
POST /api/projects/{projectId}/picoc-wizard/confirm
GET  /api/projects/{projectId}/picoc-wizard/confirmation
```

Do not implement these routes until the persistence contract, state machine, revision behavior, response visibility, and audit requirements are approved. Confirmation must atomically persist a selected suggestion/manual node plus audit/revision as approved; it must not write the legacy AI setup or protocol documents. The read route must never return unconfirmed state to members.

## Provider adapter requirements and unresolved facts

Before fixing the upstream request implementation, verify from authoritative provider documentation:

1. The supported taxonomy entity types and canonical IDs for all four levels.
2. Parent/child filters and whether each level can be browsed independently.
3. Search syntax, alias support, language behavior, result ordering, and duplicate handling.
4. Pagination mechanism and whether it is stable while the taxonomy changes.
5. Provider rate limits, accepted authentication, `Retry-After` behavior, and whether taxonomy calls count against the same quota as `/text`.
6. Whether each result includes a parent or full lineage, and how missing/retired nodes are represented.

No assumptions about these details should be encoded in the frontend. The adapter contract should preserve opaque provider IDs and map only verified provider fields.

## Authorization and rate policy proposal

- Require application authentication and project authorization server-side.
- OWNER may classify, browse/search taxonomy, and (after the persistence contract is approved) confirm.
- A project member may read only the confirmed record. A project reviewer or any other role must follow the approved role matrix; current `requireProjectRole('MEMBER')` admits all recognized roles and is not sufficient to express “confirmed results only.”
- A taxonomy query is project-scoped even though the catalog is shared. It must not let a caller supply a provider URL or arbitrary filter expression.
- Reuse a shared global OpenAlex rate gate for all outbound OpenAlex calls, or approve a separate quota model before implementation. Do not create a taxonomy path that bypasses the T-03 throttle. Firestore transactions should reserve a slot only; provider HTTP happens outside the transaction. Every retry reacquires a slot.
- Taxonomy caching is a recommendation, not a decided policy. If approved, cache normalized public taxonomy only, key it by normalized level/parent/search/provider version, enforce application expiry, and bound payload size. Decide TTL and invalidation with the provider contract.

## Error contract proposal

Keep the application error envelope stable and map provider failures to safe public codes. Never return the API key, raw provider body, source title/abstract, or provider URL.

| HTTP | Candidate public codes | Frontend behavior |
|---:|---|---|
| 400 | `OPENALEX_INVALID_INPUT`, `TAXONOMY_INVALID_QUERY` | Show validation; no retry |
| 401 | `UNAUTHORIZED` | Existing authentication flow |
| 403 | `FORBIDDEN` | Show access denied |
| 404 | `PROJECT_NOT_FOUND` or `TAXONOMY_NODE_NOT_FOUND` | Show not found; do not retry automatically |
| 429 | `OPENALEX_RATE_LIMITED` / `TAXONOMY_RATE_LIMITED` | Offer explicit retry after cooldown if known |
| 502 | `OPENALEX_REJECTED`, `OPENALEX_MALFORMED_RESPONSE`, `TAXONOMY_PROVIDER_ERROR` | Safe upstream error; manual browsing remains available if appropriate |
| 503 | `OPENALEX_CONFIGURATION`, `OPENALEX_RATE_LIMITER_UNAVAILABLE`, `TAXONOMY_UNAVAILABLE` | Explain service is unavailable; explicit retry only where retryable |
| 504 | `OPENALEX_TIMEOUT`, `TAXONOMY_TIMEOUT` | Explain timeout; offer explicit retry |

T-03’s `OpenAlexTextError` already has a `retryable` property, but the current generic error handler emits only `{success:false,error:{code,message}}`. Decide whether HTTP clients infer retryability from code/status or whether the API envelope will be extended. Do not expose an unreviewed provider error payload.

## Required contract tests after approval

- Query parsing: all levels, required/optional parent rules, bounded search/cursor/limit, unknown parameters, malformed IDs.
- Mapping: IDs and labels preserved; parent/ancestor mapping; incomplete hierarchy; empty results; duplicate handling; stable page continuation.
- Provider behavior: local HTTP mocks only; timeout, rate limit, malformed payload, 4xx/5xx, bounded retries, retry reacquires shared limiter.
- Cache: hit, expiry, normalized key, no raw input persistence, behavior on cache outage.
- Authorization: unauthenticated, project missing, non-member, OWNER, member read-only, reviewer/other role denied according to the approved matrix, global ADMIN according to existing middleware policy.
- Privacy/regression: no provider call before explicit classify; consent reset after either input changes; no API key/provider URL/raw body in response or logs; no legacy Firestore writes.
- Emulator: competing backend instances share the same approved outbound rate gate.

## Decisions required before implementation

1. Verify provider endpoints, query/filter syntax, hierarchy fields, pagination, quota, and API-key requirements using authoritative docs.
2. Approve the normalized taxonomy item shape and whether parent or full ancestors are returned.
3. Approve `parentId` requirements, search semantics, page size/default, ordering, cursor, and duplicate policy.
4. Approve caching TTL/invalidation and how taxonomy calls share the T-03 global rate gate.
5. Approve exact consent assertion for classify requests and API error envelope/retryability.
6. Approve role treatment for project member versus reviewer, and the canonical persistence/confirmation contract before adding confirm/read endpoints.

Q1–Q8 were not available and are not inferred here. This document remains a proposal until reviewed and approved.
