# T-04 PICOC Wizard persistence contract

**Status: proposal for product and technical review.** This document does not authorize implementation. Storage location, field meanings, state transitions, retention, and read permissions remain subject to approval. It does not answer Phase 0 handoff questions Q1–Q8.

## Scope and invariants

- Persist field-confirmation workflow data only after this contract is approved.
- Never redirect the new workflow into `projects/{projectId}/aiSetup/details` or `projects/{projectId}/protocol/main`.
- A classifier result or manually browsed topic is a suggestion/selection, not a confirmation.
- Require an OWNER action to confirm. A project member may read only an already confirmed result, subject to the final role matrix.
- Bind each outbound classification to fresh confirmation of the exact title and abstract and consent for that request. A prior consent does not authorize a later request.
- Do not add `QuestionType` or introduce review-type/status semantics here.

## Confirmed implementation facts

- T-01 currently defines a strict `PicocWizardData` schema with `schemaVersion: 1`, setup fields, structured PICOC term arrays, and research questions. It does not define OpenAlex metadata or a confirmation record.
- T-03 exports `OpenAlexTextService.classify(OpenAlexTextInput): Promise<OpenAlexTextResult>`. Its normalized result is `{ classifierVersion: "2", primaryTopic, topics, keywords, providerNote }`. `primaryTopic` is nullable; topic hierarchy and scores are optional; topics/keywords may be empty; `providerNote` is nullable.
- T-03 cache documents omit title/abstract. That is a cache behavior, not a decision about whether the confirmation workflow may persist the owner-confirmed inputs.
- Existing legacy setup writes update `aiSetup/details`, project description/domain, and `protocol/main` together. T-04 must not change or call this writer.
- Firestore has a 1 MiB per-document limit. T-01 uses a 900 KiB serialized-document ceiling as a safety margin. Firestore transactions require reads before writes; network calls must not occur inside a transaction.

## Proposed logical model (not approved)

Evaluate a separate record under a project-owned namespace, for example:

```text
projects/{projectId}/picocWizard/fieldConfirmation
projects/{projectId}/picocWizard/fieldConfirmation/events/{eventId}
```

This path is a candidate only. The alternative is to extend the existing canonical T-01 document. Do not choose between them until schema compatibility, read paths, retention, and product ownership are approved. In either option, legacy documents remain untouched.

Candidate current-state fields:

```ts
interface FieldConfirmationRecordProposal {
  schemaVersion: number;                 // versioning field name/value needs approval
  revision: number;                      // monotonically increasing optimistic version
  status: string;                        // state names/transitions need approval
  input: {
    title?: string;                      // raw-input retention needs privacy approval
    abstract?: string;                   // raw-input retention needs privacy approval
    normalizedInputHash: string;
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
  selection?: {
    topic: OpenAlexTopic;
    source: "suggested" | "manual";
    keywords: Array<OpenAlexKeyword & { source: "suggested" | "manual" }>;
  };
  confirmation?: {
    confirmedAt: FirebaseFirestore.Timestamp;
    confirmedBy: string;
    inputVersion: number;
    classificationVersion?: "2";
  };
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}
```

`OpenAlexTopic` and `OpenAlexKeyword` above mean the exact normalized T-03 types, not new provider fields. Preserve provider order and optional hierarchy; do not reinterpret `score` as a probability or percentage. The `selection` field is intentionally separate from `classification` so a provider suggestion cannot silently become an owner decision.

Candidate immutable event fields:

```ts
interface FieldConfirmationEventProposal {
  eventId: string;
  type: string;                           // event vocabulary needs approval
  actorId: string;
  occurredAt: FirebaseFirestore.Timestamp;
  revision: number;
  inputHash?: string;                     // never repeat title/abstract in audit events
  disclosureVersion?: string;
  consentScope?: string;
  selectedTopicId?: string;
  selectedKeywordIds?: string[];
  idempotencyKey?: string;
}
```

Whether to persist every consent event, provider attempt, manual selection, and confirmation as append-only events is a product/privacy decision. If approved, event records should not contain raw title/abstract or API credentials.

## Input, consent, status, and update semantics for approval

- The UI requires a non-empty title and abstract supplied or explicitly confirmed by the OWNER. It must not infer abstract from project description/objective. The T-03 normalized combined input must meet its 20–2000 character bound; each raw string is bounded to 4000 characters.
- The UI obtains consent for the current request after displaying the approved disclosure. Any title/abstract edit invalidates the local confirmation and consent. Backend persistence of consent evidence, exact scope, disclosure version, and timestamp is undecided.
- Candidate state progression: `draft → classified → awaiting_confirmation → confirmed`, with an explicit no-topic outcome and provider failure behavior. These labels and transitions are proposals, not a decided enum. A provider error should not erase a previously confirmed result.
- When inputs change or the owner reclassifies, whether the old confirmation remains active, becomes stale, or is superseded must be decided before implementation. Do not silently leave an old result appearing current.
- Preserve omission/empty/null distinctions in the approved schema. T-03’s `null` primary topic and provider note plus empty arrays are valid classifier results; they are not equivalent to an owner-confirmed empty choice.

## Authorization proposal

| Actor | Classify / browse / select / confirm | Read unconfirmed work | Read confirmed result |
|---|---:|---:|---:|
| Unauthenticated | 401 | 401 | 401 |
| Non-member | 403 (or 404 only if product adopts concealment) | 403 | 403 |
| OWNER / global ADMIN | Allow | Allow | Allow |
| Project member | Deny | Deny | Allow |
| Reviewer or other project role | Resolve explicitly before implementation | Resolve explicitly | Resolve explicitly |

The requirement “member can view confirmed only” is explicit in the T-04 plan. The backend’s existing `requireProjectRole('MEMBER')` accepts every recognized project role, including reviewers; it must not be treated as implementing this matrix without a role-specific check. Project authorization must be enforced server-side, not only by frontend guards.

## Atomic writes and optimistic concurrency proposal

For every state change, require `expectedRevision` (and preferably a client-generated idempotency key). In one Firestore transaction:

1. Read the project and membership records needed for the authorization decision, unless trusted global-admin authorization applies.
2. Read the current confirmation record and any idempotency/event record needed to recognize a retry.
3. Complete all reads before scheduling any writes.
4. If `expectedRevision` differs from the stored revision, abort with HTTP `409` and stable code `PICOC_WIZARD_REVISION_CONFLICT`. Return the current revision only; do not expose another user’s draft content.
5. Otherwise write the incremented record and the corresponding event atomically. Do not update either legacy document.

The HTTP/OpenAlex request must finish before any Firestore transaction begins. A transaction callback may be retried by Firestore, so it must contain no network call, logging with sensitive input, or non-idempotent side effect. Keep the current record below the 900 KiB safety cap and comfortably below Firestore’s 1 MiB hard limit; keep events small and separate. Do not use a large batch fan-out. Idempotent retry behavior and whether one or multiple event writes are required need approval.

Proposed conflict response:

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

The current global error middleware omits arbitrary error details. Adding `currentRevision` would require a deliberate API error-contract decision rather than leaking a custom response accidentally.

## Timestamp and size decisions

Recommendation for review: use Firestore `Timestamp` values and server timestamps for persisted audit times, with an explicit `inputVersion` and revision. Existing legacy `updatedAt` values are ISO strings, so this proposal does not imply a legacy format change. Approve whether new APIs serialize timestamps as ISO-8601 strings or epoch milliseconds.

Enforce the canonical Zod contract before writing, bound topic and keyword counts/string lengths, and measure serialized UTF-8 JSON bytes before transaction writes. The final limits must account for Firestore metadata and event records; do not rely on TTL or cleanup to keep an oversized current-state document valid.

## Decisions required before implementation

1. New collection/doc path versus extension of the T-01 canonical record.
2. `schemaVersion` versus `contractVersion`, state names, allowed transitions, and whether drafts are persisted.
3. Raw title/abstract retention versus hash-only storage, including deletion/retention policy.
4. Exact consent evidence to retain, its scope, and disclosure versioning.
5. Provenance and shape for manual versus suggested topics/keywords, including whether T-03 scores are stored.
6. Behavior when input changes after a confirmed result and when reclassification returns no topics or fails.
7. Confirmation audit/event retention and idempotency semantics.
8. Role definitions for “member”, reviewer, and global admin, including whether project membership is rechecked inside the write transaction.
9. Timestamp serialization, document limits, and the conflict response shape.

No decision above is inferred from unavailable Q1–Q8.
