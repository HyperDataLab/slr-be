# ADR-001: Optional Redis L1 cache for API reads

- Status: Accepted
- Date: 2026-11-04

## Context

Frequently repeated authorization, paper-statistics, filter-metadata, and provider-cache reads add Firestore latency and cost. The API must also remain usable in local environments where Redis is not configured or temporarily unavailable.

## Decision

Add an optional Redis cache with bounded process-local TTL fallback. Firestore remains the durable source of truth. Authorization entries use short TTLs and are invalidated by the API paths that change roles or repository API client credentials. Paper pool/statistics, filter metadata, PRISMA/extraction summaries, master/checklist catalogs, Repository API taxonomy/search/facets/metadata-source and artifact-manifest lists, OpenAlex taxonomy/text, and citation-discovery entries use Redis as an L1 in front of their existing Firestore/provider paths. Repository API cache keys include API client identity and allowed project IDs, and artifact lists recheck Work access before a cache hit; incremental `/changes` and artifact downloads remain uncached to preserve freshness and signed-download behavior.

## Consequences

- Multiple backend instances can share hot cache entries when configured with `REDIS_URL`.
- When Redis is unavailable, the API falls back to a bounded in-process cache; entries remain process-local and short-lived.
- Authorization changes made outside the API invalidation paths can remain cached until the 10–15 second role TTL expires.
- Direct Firestore taxonomy edits that bypass the synchronization service can remain cached for up to one hour.
- Extraction, live PRISMA summaries, and artifact manifests may lag by 3 seconds; paper-pool lists by 2 seconds; Repository API search/facets/metadata-source lists by 5 seconds. Master-source usage counts may lag by 15 seconds; checklist templates may lag by 30 minutes if changed outside the service path.
- Firestore-backed provider caches remain available after Redis restarts.
- Redis is ephemeral and is not a source of truth; local Compose binds its port to loopback only.
