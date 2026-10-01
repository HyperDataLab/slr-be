# Reviewer Flow API Contract

Status: Gate 0 baseline, 2026-10-01

This document freezes the contract used by the reviewer-flow hardening plan. It is the source for implementation and contract tests; a route is not considered migrated merely because a compatibility adapter returns `200`.

## Canonical ownership and roles

- `ADMIN` is a global role. It has the same project-management authority as `OWNER`.
- `OWNER` owns a project and may manage members, assignments, lifecycle, conflict resolution, and exports.
- `REVIEWER` may read project data allowed by assignment and submit work only for assigned papers and phases.
- `VIEWER` is read-only and may see only released/aggregate results.
- `LECTURER` and `MEMBER` are legacy role labels. They remain accepted only during migration and must not grant reviewer writes or bypass assignment checks.

The effective role must come from the authenticated request project context. Controllers must not read an independent role field from `req`.

## Canonical URL space

The project is the review-process boundary. Canonical APIs are plural and project-scoped:

| Capability | Canonical endpoint family | Gate 0 status |
|---|---|---|
| Project and members | `/api/projects/:projectId/...` | Existing, authorization audit required |
| Screening decisions | `/api/projects/:projectId/screening` | Partial; assignment guard required |
| Review-process lifecycle | `/api/projects/:projectId/review-processes` | Implemented; release/E2E verification remains |
| Quality assessment | `/api/projects/:projectId/quality` | Canonical module implemented; FE dashboard adapter remains under Phase 07 |
| Data extraction | `/api/projects/:projectId/extraction` | Canonical module implemented; FE workspace adapter remains under Phase 07 |
| AI extraction-field suggestions | `/api/projects/:projectId/ai-setup/suggest-extraction-fields` | Canonical OWNER route; returns explicit `501` when the provider is unavailable |
| Synthesis and PRISMA | `/api/projects/:projectId/synthesis`, `/api/projects/:projectId/prisma` | Existing; reviewer-flow authorization audit required |

Legacy `/study-selection`, `/quality-assessment`, `/data-extraction-processes`, and singular `/review-processes/:id` routes are adapters only. They must translate IDs, delegate to canonical services, preserve the error contract, and never contain separate business logic.

## Assignment model

Project membership and reviewer assignment are different concerns:

```text
projects/{projectId}/reviewProcessPapers/{paperId}
  -> membership in the review corpus

projects/{projectId}/reviewAssignments/{phase}_{paperId}
  -> phase, paperId, reviewerIds, assignedBy, status, createdAt, updatedAt
```

The new assignment record is authoritative after cutover. Existing `reviewerIds`, `memberIds`, and `assignedReviewers` fields are retained only for rollback/backfill verification until the compatibility sunset gate passes.

Screening assignments require exactly two distinct `REVIEWER` users. Assignment changes are owner/admin operations, idempotent, audited, and must not silently remove an active reviewer submission.

## Phase and visibility rules

- Screening, QA, and extraction writes require `REVIEWER` plus an active assignment for the requested phase and paper.
- `OWNER` and global `ADMIN` may assign, review all submissions, resolve conflicts, reopen work, and export full data.
- A reviewer may see their own blind decision/draft and only the minimum aggregate state needed to continue work.
- Other reviewer identities and individual decisions remain hidden until the configured release/consensus condition.
- `VIEWER` has no write access and sees released or aggregate projections only.
- Reads, statistics, progress, and exports use the same policy as writes; a read endpoint must not leak hidden reviewer data.

## Lifecycle source of truth

There is one authoritative review-process record under the project. It stores status, phase, actor, timestamps, and audit references. Valid transitions are explicit and idempotent:

`DRAFT -> ACTIVE -> COMPLETED`; `ACTIVE -> CANCELLED`; `COMPLETED -> REOPENED -> ACTIVE`.

Adapters must read and write this record through the canonical lifecycle service. Project metadata may mirror a summary, but it is not authoritative.

## Error contract

All canonical endpoints use the existing API response shape and must preserve these semantics:

- `401`: missing, invalid, or expired authentication.
- `403`: authenticated but not a project member, wrong role, or not assigned to the paper/phase.
- `404`: project, paper, assignment, or resource does not exist in the caller's visible scope.
- `409`: duplicate decision, invalid state transition, unresolved conflict, or concurrent assignment/version conflict.
- `400`: malformed input or invalid enum/value.

Error payloads must not expose reviewer identities, hidden decisions, secrets, or internal stack traces.

## Compatibility and cutover

Compatibility mounting is controlled by `ENABLE_COMPATIBILITY_ROUTES`. When disabled, legacy adapters are not mounted. When enabled, adapters emit route telemetry containing endpoint, actor role, status, and count only; they must not log secrets or paper content.

The FE migration is complete only when the API mapping inventory has a canonical owner, role policy, assignment policy, response contract, and persistence behavior for every reviewer-flow call. Phase 00 does not claim that FE calls are already migrated.

## Gate 0 exit criteria

1. This contract and the FE-to-BE inventory are reviewed together.
2. Role terminology and legacy mappings are explicit.
3. Canonical endpoint owners and known partial/missing implementations are recorded.
4. Assignment backfill, rollback retention, and cutover authority are recorded.
5. Lifecycle, blind visibility, parser dependency, telemetry, and export privacy decisions are explicit.
6. Contract tests can be added without relying on compatibility success responses.
