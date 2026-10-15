# T-04 OpenAlex taxonomy API contract

**Status: draft for review only.** This document is neither an approved provider specification nor an implementation contract. No live OpenAlex request was made. It does not answer Phase 0 questions Q1–Q8. Product Owner decisions recorded 2026-10-15 are decisions about product behavior only; they do not approve this contract.

The [T-04 Contract Review Decision Log](T04_Contract_Review_Decision_Log.md) is the canonical register for approved baseline decisions, Product Owner decisions, unresolved findings, evidence gaps, and readiness. Follow its current decision record; this draft's examples remain proposals unless explicitly marked otherwise.

## Verified current boundary

- T-03 calls server-side OpenAlex `/text?version=2` and exports `OpenAlexTextService.classify(OpenAlexTextInput): Promise<OpenAlexTextResult>`.
- Its normalized result contains `classifierVersion`, nullable `primaryTopic`, `topics[]`, `keywords[]`, and nullable `providerNote`. Topic hierarchy and score fields are optional.
- T-03's normalizer maps provider `primary_topic` and `topics[]` independently; it does not remove the primary topic from the array.
- The backend has no registered T-03 HTTP route, taxonomy browser adapter, or T-04 route. T-03's API key is server-side optional configuration; the service returns a configuration error when absent.
- The T-03 service checks its result cache before API-key and rate-limiter checks. Any future route must enforce OWNER authorization, both confirmed inputs, and fresh per-request consent before calling the service, even if a cache hit is expected (F-12).
- `OpenAlexTextError` is not an `AppError`; absent an explicit mapping, generic middleware emits HTTP 500 and the standard `{success:false,error:{code,message}}` envelope. It does not include `retryable` or `Retry-After` (F-07).
- The browser must not call OpenAlex directly or receive the API key.

## Candidate application API (not approved)

These routes and envelopes are examples only. Existing backend success conventions include `success`, `isSuccess`, `data`, `message`, and `errors`; the generic error envelope differs. Route envelope compatibility is open (F-17).

### Taxonomy browse/search

```http
GET /api/projects/{projectId}/picoc-wizard/taxonomy?level=topic&parentId={opaque-id}&search={text}&cursor={opaque-token}&limit=25
Authorization: Bearer <application access token>
```

Candidate query contract:

| Parameter | Candidate meaning | Open contract point |
|---|---|---|
| `level` | `domain`, `field`, `subfield`, or `topic` | Closed enum is technically feasible; required parent matrix needs adapter tests. |
| `parentId` | Restrict results to selected parent | Preserve provider ID opaquely; exact filter serialization and accepted ID form need verification. |
| `search` | Provider text search | Bound input; alias coverage and localization are not verified. |
| `cursor` | Pagination continuation | Opaque only; no snapshot stability promise. Expiry/restart behavior is open. |
| `limit` | Page size | A local default/max is an application choice, not a provider limit. |

The intended manual hierarchy is domain → field → subfield → topic. Do not accept a caller-supplied provider URL or arbitrary filter expression. Candidate response:

```json
{
  "success": true,
  "isSuccess": true,
  "data": {
    "items": [{
      "id": "<provider-id>",
      "label": "<display name>",
      "level": "topic",
      "parent": { "id": "<provider-id>", "label": "<display name>", "level": "subfield" }
    }],
    "nextCursor": null
  },
  "message": "",
  "errors": null
}
```

This item shape is a proposal. Choose either a parent chain or an ancestors list rather than duplicating lineage. Return only hierarchy data actually supplied by the provider; missing ancestors stay missing.

### Classify text

```http
POST /api/projects/{projectId}/picoc-wizard/openalex/text
Content-Type: application/json
Authorization: Bearer <application access token>
```

```json
{
  "title": "OWNER-confirmed title",
  "abstract": "OWNER-confirmed abstract",
  "consent": { "disclosureVersion": "<approved-version>", "accepted": true }
}
```

The consent body is illustrative, not an approved schema. Product baseline requires both title and abstract to be explicitly entered or confirmed by the OWNER, and disclosure/consent for every classification request. The server must verify the actor and both non-empty bounded fields, then enforce fresh per-request consent before `classify()`. Edits to either field invalidate client consent; the server must not rely on browser state or an earlier consent event. The exact server-verifiable consent attestation/evidence is open under P-07. T-03 permits an omitted abstract, so its input schema alone is insufficient.

Candidate classifier response follows the T-03 normalized result type. OpenAlex documents `primary_topic` separately and says `topics` contains the same three topics, best first. Therefore T-03's raw `topics[]` must not be called an alternatives-only list.

**Product decisions recorded 2026-10-15:** only one primary topic may be confirmed; alternatives and keywords remain unconfirmed. If any topic ID is invalid, reject the entire normalized result without repairing it. Deduplicate by exact ID, keeping the first occurrence and preserving order.

**F-04 normalization algorithm — technical contract detail still open:** the implementation contract must define canonical topic-ID validity and apply exact-ID comparisons consistently. Recommended precise rule for review: validate every supplied topic ID first; if any is invalid, reject the complete normalized result; otherwise remove all alternative entries whose exact canonical ID equals the primary ID, then deduplicate remaining IDs by exact equality, keeping the first and preserving order. If primary is null, remove no primary matches. Do not match labels, scores, URI suffixes, or hierarchy text. This proposed algorithm does not change T-03 and does not automatically confirm any suggestion. Do not interpret the approved invalid-ID and deduplication choices as approval of this entire algorithm until the contract wording is accepted.

For an empty provider result, the approved product baseline permits OWNER manual taxonomy browsing, but manual selection remains unconfirmed until OWNER confirmation. No classifier invocation may happen merely because the project was opened. No scores may be displayed as percentages.

### Confirmation and member read (not approved)

Candidate paths:

```http
POST /api/projects/{projectId}/picoc-wizard/confirm
GET  /api/projects/{projectId}/picoc-wizard/confirmation
```

Do not implement these routes until path/schema, revision and conflict semantics, idempotency, state transitions, history, retention, and response visibility are finalized. Confirmation requires an explicit OWNER action. The member read must never expose unconfirmed inputs, drafts, or intermediate classification. Product Owner decisions approve an explicit empty state when no current confirmation exists, with no title, abstract, draft, or intermediate classification data; exact response shape remains open. REVIEWER may read the current confirmed result only; role mapping for other recognized roles remains to be verified against project membership conventions.

## Verified provider facts

Official OpenAlex Help Center pages reviewed 2026-10-15. These establish provider capabilities only, not this application contract. No live provider API request was made.

| Area | Verified documentation fact | Boundary / unresolved point |
|---|---|---|
| Taxonomy hierarchy | Four levels: domain → field → subfield → topic. Docs describe 4 domains, 26 fields, 252 subfields, and about 4,516 topics. | Do not assume every topic has complete lineage in every response. |
| IDs | Topic IDs are shown as `T####`; entity `id` examples are canonical OpenAlex URIs. Domain, field, and subfield identifiers have their own forms. | Keep IDs opaque and preserve exact returned form; adapter request/response representation remains to verify. |
| Endpoints/filters | `/domains`, `/fields`, `/subfields`, and `/topics` have list and singleton endpoints. Hierarchy filters are documented, including topics by subfield/field/domain IDs. | Exact filter serialization and accepted parent/ID matrix need adapter tests. |
| Search | Generic search docs say Topics/Keywords search `display_name` and `description`. Domain, field, and subfield records expose `display_name_alternatives`. | **Unsupported assumption:** reviewed docs do not clearly say generic `search` matches aliases. Do not promise alias search or localization. |
| Paging | `per_page` is 1–100; basic paging is limited to the first 10,000 results. Cursor paging follows `meta.next_cursor`; later pages require a free API key. | **Unsupported assumption:** docs do not promise cursor stability or a consistent snapshot while taxonomy changes. Treat cursor as opaque; expiry/restart behavior is open. |
| Authentication/rate | General API docs describe key tiers and 429 conditions. `/text` docs separately state one request per second. | No taxonomy-specific limit was verified. Preserve the approved application-wide gate. Key provisioning remains open (F-18/Q8). |
| `/text` shape | Docs describe `primary_topic` and `topics` as the same three topics in best-first order; no-topic results may have empty `topics` and a `meta.note`. | T-03 copies both independently. Apply the still-to-be-finalized F-04 normalization contract at the T-04 boundary; do not change T-03. |

Sources: [Domains](https://help.openalex.org/data/domains/), [Fields](https://help.openalex.org/data/fields/), [Subfields](https://help.openalex.org/data/subfields/), [Topics](https://help.openalex.org/data/topics/), [Filtering](https://help.openalex.org/api/filtering/), [Searching](https://help.openalex.org/api/searching/), [Paging](https://help.openalex.org/api/paging/), [Authentication](https://help.openalex.org/api/authentication/), and [Tag Aboutness (`/text`)](https://help.openalex.org/api/tag-aboutness/).

## Authorization, throttling, and error questions

- Require application authentication and project-scoped server authorization. OWNER performs classify/browse/select/confirm. The approved baseline allows project members to read confirmed results only. Existing `requireProjectRole('MEMBER')` accepts every recognized project role, so it does not by itself implement OWNER actions or confirmed-only response filtering. REVIEWER's exact role mapping remains P-05.
- Taxonomy is a shared provider catalog but requests remain project-scoped. Do not allow arbitrary upstream URLs/filters.
- All OpenAlex outbound calls must honor the approved shared application rate gate. Current Firestore-backed T-03 limiter is specifically used by `/text`; a taxonomy adapter must not bypass it. Reserve a slot transactionally, perform provider HTTP outside transaction callbacks, and reacquire a slot for every retry. Whether the existing gate is technically shared by taxonomy is unresolved (F-06).
- Taxonomy cache TTL/invalidation is not decided. If approved, cache bounded normalized public taxonomy only, never source title/abstract or secrets.
- Proposed safe errors are not existing endpoint behavior. Current generic errors omit `retryable` and `Retry-After`; plain `OpenAlexTextError` becomes generic HTTP 500 absent explicit mapping. Decide code/status/envelope for provider rejection, malformed data, timeout, unavailable/configuration, rate-limit, and expired cursor. Do not return API keys, provider bodies/URLs, or source inputs.

Candidate mapping, subject to contract review: 400 validation; 401 unauthenticated; 403 forbidden; 404 project/node not found; 429 rate limit; 502 rejected/malformed upstream; 503 unavailable/configuration/limiter; 504 timeout. This is a proposal, not a finalized contract.

## Required contract tests after approval (documentation only)

These are scenarios to add later; no tests were edited or run in this documentation update.

### F-04 normalization and confirmation boundary

Required regressions reflecting the Product Owner choices: reject the whole result when any topic ID is missing/invalid; deduplicate by exact ID keeping first occurrence/order; alternatives matching the primary ID must not be presented as a second confirmable topic; only the primary is confirmable; alternatives and keywords remain suggestions. These tests are documentation requirements only and must not be edited or executed in this review.

1. Primary ID appears once at first index: keep primary field, omit it from alternatives, preserve other-entry order.
2. Primary ID appears once later: omit it and preserve all other order.
3. Primary ID appears multiple times: omit every exact-ID match.
4. Same display label but different canonical ID: retain the different-ID entry.
5. Repeated non-primary exact ID: retain only the first occurrence and preserve the order of remaining first occurrences.
6. Null/missing primary and empty topics: do not invent a primary; no-topic/manual-browse behavior follows only after its separate contract is approved.
7. Empty keywords and nullable provider note remain so; they do not imply an empty confirmed selection.
8. Missing, empty, malformed, and noncanonical IDs: reject the entire normalized result if any topic ID is invalid; never repair or match by label, score, suffix guess, or hierarchy.
9. Primary, alternatives, keywords, and manual selection remain suggestions/metadata until an explicit OWNER confirmation.
10. Classify route rejects non-OWNER, absent title/abstract, and absent/stale per-request consent before invoking service, including mocked cache-hit path.

### Browse/provider contract

- Validate each level, parent requirements, bounded query/cursor/limit, unknown parameters, and malformed IDs.
- Cover exact filter serialization and returned opaque IDs with local HTTP mocks.
- Test only documented search behavior until alias support is verified; no alias capability assertion now.
- Test first page and opaque `next_cursor` forwarding. Do not parse cursors or assert cross-page snapshot stability. Test expiry behavior only after approved.
- Map only returned lineage; cover incomplete hierarchy, empty pages, and order/duplicate policy once chosen.
- Mock timeouts, 429, malformed response, 4xx/5xx, bounded retries, and slot re-acquisition. No live provider calls.
- Test cache behavior only after TTL/outage contract is approved; no raw inputs or credentials in persisted cache.
- Authorization: unauthenticated, missing project, non-member, OWNER, each recognized role, global ADMIN; verify member endpoint never leaks drafts/unconfirmed data and no-result response follows P-06 if approved.
- Regression/privacy: no automatic classify on project open, no reused consent, no API key/provider URL/raw body/source input in client response/logs, and no writes to legacy `aiSetup/details` or `protocol/main`.
- Emulator integration: multiple backend instances share the approved outbound rate gate.

## Open items and readiness

The [decision log](T04_Contract_Review_Decision_Log.md) records the Product Owner decisions and remaining findings. Alias-search coverage and cursor stability remain unsupported assumptions. Exact filters, taxonomy result shape/order, error contract, cache behavior, key operations, and shared limiter integration need verification or technical contract closure. The original handoff and named PICOC PRD have not been located/read; Q1–Q8 remain blocked. This draft is **NOT READY FOR IMPLEMENTATION**.
