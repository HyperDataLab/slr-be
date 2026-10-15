# T-04 PICOC Wizard persistence contract

**Status: draft for review only.** This is not an approved schema or implementation contract. Product Owner decisions recorded 2026-10-15 settle several product behaviors, but schema/path details, exact error and hash contracts, official retention policy, and missing source requirements remain unresolved. It does not answer handoff questions Q1–Q8.

The [T-04 Contract Review Decision Log](T04_Contract_Review_Decision_Log.md) is the canonical status register. Follow its Product Owner decisions and remaining blockers; this draft's examples are not an approved implementation contract.

## Scope and invariants

- This contract concerns only the T-04 field-confirmation workflow.
- Preserve existing PICOC writes and behavior. Never update, reuse, or route T-04 writes through `projects/{projectId}/aiSetup/details` or `projects/{projectId}/protocol/main`.
- Do not infer QuestionType, review-type enums, READY transitions, or Quality Gate rules.
- Approved baseline: OWNER explicitly confirms both title and abstract; each classification request requires disclosure/consent; OpenAlex output is suggestion-only; empty results permit manual browse but manual choice is not confirmation; OWNER operates the workflow and members see confirmed results only.
- Only one primary topic may be confirmed; alternatives and keywords remain unconfirmed suggestions/metadata (P-04/F-04 decision recorded).
- Require fresh per-request consent before calling T-03, including when its cache can return without contacting OpenAlex. Consent evidence is retained for 90 days (P-07); canonical hash representation and expiry deletion remain open.

## Verified repository behavior

- `src/modules/picoc-wizard/picoc-wizard.schemas.ts` defines a strict T-01 `PicocWizardData` schema with `schemaVersion: 1`, setup/PICOC terms/research questions, and a 900 KiB serialized JSON safety ceiling. It does not define OpenAlex metadata or T-04 confirmation state.
- There is no T-04 persistence writer or registered T-04 route in the current backend. A separate project-scoped T-04 Firestore path is approved in principle, but the sample path below remains a candidate, not an existing Firestore path; finalize exact layout technically (F-01).
- T-03's `OpenAlexTextResult` includes classifier version `2`, nullable primary topic, topics, keywords, and nullable provider note. Hierarchy and scores are optional. T-03 cache stores result/timestamps without raw title/abstract and has a 24-hour success-cache expiry; that cache does not decide T-04 snapshot retention (F-13).
- Existing `ai-setup.service.ts` reads `projects/{projectId}/aiSetup/details` and `projects/{projectId}/protocol/main`. When `aiSetup/details.picoc` exists, it is used as a whole via nullish precedence; it is not field-by-field merged with protocol. Otherwise protocol PICO arrays are joined with `", "`; protocol `pico.comparison` maps to form `picoc.comparator`. Research questions use `aiSetup/details.researchQuestions ?? protocol.researchQuestions`, so an existing empty array is authoritative. Protocol rows map `id || code || rq_<1-based-index>` to ID and `questionText || question || ''` to text.
- The legacy setup writer writes `aiSetup/details`, project description/domain, and merge-writes `protocol/main`; protocol PICOC form strings become one array item (not comma-split). Its merge preserves protocol fields outside the fields it owns, including selection criteria and OSF registration fields. T-04 must not call or alter it.
- `requireProjectRole('MEMBER')` allows all recognized project roles; `REVIEWER` is recognized and legacy `MEMBER` maps to `LECTURER`, while global `ADMIN` maps to `OWNER`. This middleware alone does not enforce OWNER-only actions or confirmed-only reads.
- `OpenAlexTextError` is not an `AppError`; generic error middleware maps it to HTTP 500 with `{success:false,error:{code,message}}`. Explicit mapping is required to expose another status/body safely.

## Candidate logical storage model (not approved)

One possible T-04-owned namespace is:

```text
projects/{projectId}/picocWizard/fieldConfirmation
projects/{projectId}/picocWizard/fieldConfirmation/events/{eventId}
projects/{projectId}/picocWizard/fieldConfirmation/idempotency/{keyHash}
```

The separate project-scoped path is approved in principle; these exact paths and schema ownership are still a technical proposal, not an existing Firestore layout. Finalize the path before implementation. Do not extend T-01's strict schema by assumption; do not touch legacy documents. Keeping a single bounded current-state document and small separate history/event/idempotency documents avoids unbounded arrays and preserves atomic updates. Organization retention and export policy for confirmed snapshots/history remain unresolved; consent evidence retention is 90 days and idempotency retention is 24 hours.

Illustrative fields only (not a schema):

```ts
interface FieldConfirmationProposal {
  schemaVersion: number;          // choose versioning policy
  revision: number;               // monotonic optimistic version
  status: string;                 // do not choose vocabulary before approval
  input?: {
    title: string;                // snapshot retained under organizational policy; deleted with project
    abstract: string;
    inputHash: string;
    inputVersion: number;
    ownerConfirmedAt: FirebaseFirestore.Timestamp;
    ownerConfirmedBy: string;
  };
  classification?: {
    provider: "OpenAlex";
    classifierVersion: "2";
    classifiedAt: FirebaseFirestore.Timestamp;
    primaryTopic: OpenAlexTopic | null;
    topics: OpenAlexTopic[];
    keywords: OpenAlexKeyword[];
    providerNote: string | null;
  };
  selection?: { topic: OpenAlexTopic; source: "suggested" | "manual" };
  confirmation?: {
    confirmedAt: FirebaseFirestore.Timestamp;
    confirmedBy: string;
    inputVersion: number;
  };
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}
```

Use exact T-03 public types where applicable; do not add undocumented provider fields or reinterpret score as a percentage. This example intentionally does not prescribe a closed `status` enum, READY state, review type, QuestionType, or Quality Gate. Per the approved P-04 decision, keywords remain unconfirmed metadata and must not be modeled as confirmed selection.

Possible small event record (vocabulary and whether to store it are unresolved):

```ts
interface FieldConfirmationEventProposal {
  actorId: string;
  occurredAt: FirebaseFirestore.Timestamp;
  revision: number;
  inputHash?: string;
  disclosureVersion?: string;
  selectedTopicId?: string;
  idempotencyKeyHash?: string;
}
```

Do not put raw title/abstract, API keys, or raw provider bodies in event records. Consent evidence retention is approved at 90 days; define its exact storage shape, hash input canonicalization, and expiry deletion mechanism before implementation.

## Input, consent, and lifecycle proposals

- The request route must require bounded, non-empty title and abstract explicitly entered/confirmed by OWNER. T-03's classification schema permits omitted abstract, so route validation must be stricter. T-03 currently bounds each raw string to 4,000 characters and normalized combined input to 20–2,000 characters; the route may enforce those limits but must not silently change T-03.
- OWNER consent is required for every classification request after the approved disclosure. Editing either input invalidates client-side confirmation/consent; the backend must receive verifiable consent for the current request and check it before any cache lookup. Retain consent evidence for 90 days; the exact attestation, hash canonicalization, and expiry mechanism remain open (P-07).
- Store the title/abstract snapshot with confirmed results and delete it with the project (P-01). Retention otherwise follows official organizational policy; the exact policy and deletion/export rules remain open. Preserve prior confirmed snapshots, mark stale when inputs change, never present stale as current, and allow only OWNER to read history (P-02/P-09). Persist server-side drafts per project, restrict them to OWNER, and delete after 30 days without update (P-03); define update semantics and cleanup technically. Provider failure preserves the prior confirmation.
- A proposed state sequence such as `draft → classified → awaiting_confirmation → confirmed` is illustrative only. Do not implement these names/transitions until the state vocabulary and no-topic/provider-failure behavior are approved (F-11).
- Preserve omission/empty/null distinctions from T-03. A null primary topic, null note, or empty array is a valid classifier result; it is not an owner-confirmed empty choice.

## Authorization proposal

| Actor | Classify/browse/select/confirm | Read unconfirmed data | Read confirmed data |
|---|---|---|---|
| Unauthenticated | Deny (401) | Deny | Deny |
| Non-member | Deny (403; concealment with 404 is undecided) | Deny | Deny |
| OWNER/global ADMIN | Allow after project authorization | Allow | Allow |
| Project member | Deny | Deny | Current confirmed only, per approved baseline |
| REVIEWER | Deny | Deny | Current confirmed only (approved P-05 decision) |
| Other recognized role | Deny | Deny | Only if explicitly defined as a project member; exact role mapping remains to be finalized |

The approved baseline allows project members to read confirmed results only. OWNER operates the workflow; REVIEWER is read-only for the current confirmed result. Other roles may read only if explicitly defined as project members. Enforce project authorization and confirmed-only filtering on the server. The existing broad `requireProjectRole('MEMBER')` must not be used as proof that a member read cannot expose unconfirmed fields. Whether project existence is disclosed as 403 or concealed as 404 remains an API/security contract detail.

## Firestore atomicity and optimistic concurrency proposal

Firestore supports atomic transactions. All transaction reads must occur before writes, transaction callbacks may run more than once under contention, and transaction functions should not perform non-idempotent side effects. Official Firestore documentation gives a 10 MiB maximum transaction request size and a 1 MiB maximum document size. T-01's 900 KiB JSON ceiling applies to its own canonical schema; it does **not** automatically constrain a separate T-04 record. Propose an independently measured UTF-8 serialized payload ceiling with margin, then validate actual Firestore document/index/request sizing in implementation.

Proposed confirm/update transaction, contingent on approval of path and P-08:

1. Finish request validation, OWNER authorization, both-input confirmation, per-request consent check, and any OpenAlex HTTP work before beginning the transaction. Never call OpenAlex inside a transaction callback. The T-03 rate-slot reservation is its own short transaction; provider HTTP occurs outside it.
2. In the T-04 transaction, read project/membership documents needed to make the authorization decision if authorization freshness must be atomic; read current state, idempotency record, and any required event/history preconditions. Complete **all reads before the first write**.
3. If an idempotency key exists, compare its payload hash. Same key/same payload replays the prior outcome; same key/different payload conflicts. Retain the key for 24 hours. Payload canonicalization and exact replay/conflict response remain open (P-08).
4. Compare `expectedRevision` with current revision. Revision starts at 1; stale expected revision conflicts. For accepted subsequent writes, increment by exactly one. Define absent-state/create semantics consistently with initial revision 1 before implementation.
5. On mismatch, perform no writes and return HTTP 409 with a stable revision-conflict code. The generic error middleware does not support extra `currentRevision`; any such field requires deliberate route/error-contract work and must not reveal draft content.
6. On success, atomically write the current state plus only the approved small event/history/idempotency documents. Keep all writes in one Firestore transaction; do not fan out or rely on a follow-up write that can leave the record partially updated. Every required read, including a potentially absent document read, precedes writes.
7. Keep callback work deterministic and side-effect-free except transaction operations. Firestore may retry it. Do not log sensitive source input from the callback.

Illustrative conflict response only:

```json
{
  "success": false,
  "error": {
    "code": "PICOC_WIZARD_REVISION_CONFLICT",
    "message": "The field confirmation changed. Reload before saving.",
    "currentRevision": 8
  }
}
```

The HTTP status/code/body and whether `currentRevision` is safe/needed remain unresolved API details. Idempotency key retention (24 hours) and same-payload replay/different-payload conflict behavior are approved; payload canonicalization and exact replay/conflict response remain open.

### Atomic write-set feasibility

A future accepted confirmation can be kept atomic with a small bounded write set: one current-state document, optionally one immutable event/history document, and optionally one idempotency outcome document. Read current revision and any existing key record, plus auth/project documents if needed, first; then write all approved docs in the same transaction. Firestore transaction limits do not require splitting this small set. Every individual document must stay below Firestore's 1 MiB limit and the aggregate transaction request below 10 MiB, including indexes/metadata; the application should impose a lower serialized payload ceiling. Do not store unbounded events or snapshots in one document. If a future requirement needs a larger write set, it needs a separately reviewed transaction design rather than partial commit semantics.

## Timestamps, API serialization, and limits

Recommendation for approval: use Firestore `Timestamp`/server timestamps for persisted audit times, and serialize API dates in one explicitly chosen form (for example, ISO-8601). Existing legacy `updatedAt` values are ISO strings; no legacy format change is implied. Decide timestamp precision and API serialization before implementation.

Apply strict Zod validation to canonical T-04 writes, bound strings, arrays, nesting, and provider metadata, and measure serialized bytes before transaction writes. Set limits below Firestore's hard document and transaction ceilings with safety margin. Bound event IDs/keys and do not use TTL or later cleanup as a substitute for staying below a document-size limit.

## Backward compatibility and cutover boundary

The legacy compatibility contract remains as implemented in `ai-setup.service.ts`:

- Read all of `aiSetup/details.picoc` when it exists; do not merge individual fields from protocol.
- An existing `aiSetup/details.researchQuestions` array, including `[]`, is authoritative over protocol questions.
- Fallback PICO mapping is `protocol.pico.population/intervention/comparison/outcome/context`; arrays become form strings with `", "`, and `comparison` maps to form `comparator`.
- Protocol RQ mapping preserves `id || code || rq_<1-based-index>` and `questionText || question || ''`.
- Existing form-string save behavior stores each non-empty form string as one protocol array element; it does not split on commas.
- The legacy protocol writer merge-writes only its owned fields, preserving fields outside wizard ownership such as selection criteria and OSF registration data.

T-04 must be additive under a separately approved new path. Do not call the legacy setup writer, change response shapes, rewrite either legacy document, repurpose legacy fields, or define a cutover/backfill in this draft. Any later migration/cutover policy requires explicit review.

## Decision tracking and readiness

The [decision log](T04_Contract_Review_Decision_Log.md) records the Product Owner decisions and remaining blockers. Technical details still open include exact path layout, role mapping, error envelope/status/body, revision absent-state semantics, payload-hash canonicalization, draft expiry mechanics, and organizational retention/deletion/export policy. F-10's Firestore mechanics are verified; the proposed bounded atomic write set is technically feasible but depends on final path/schema and write-set decisions. The original handoff and PICOC PRD referenced by it have not yet been located or verified; Q1–Q8 remain blocked. This draft is **NOT READY FOR IMPLEMENTATION**.
