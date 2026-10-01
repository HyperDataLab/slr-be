# Compatibility route sunset runbook

Compatibility routes are migration adapters only. They are controlled by `ENABLE_COMPATIBILITY_ROUTES` and emit process-local telemetry with method, endpoint, project ID, actor role, HTTP status, and request count. Request bodies, query values, secrets, actor IDs, and paper content are never logged.

## Release-window gate

1. Keep `ENABLE_COMPATIBILITY_ROUTES=true` and `REVIEW_ASSIGNMENTS_READ_MODE=DUAL` while the frontend migration is deployed.
2. Observe one complete release window. Capture compatibility request counts and 4xx/5xx rates from the application logs.
3. Approve sunset only when every migrated reviewer-flow endpoint has zero compatibility calls, no new contract/E2E failures, and the assignment backfill report has zero unexplained mismatches.
4. Set `REVIEW_ASSIGNMENTS_READ_MODE=CANONICAL`, restart the BE, and run the smoke/contract suite.
5. Set `ENABLE_COMPATIBILITY_ROUTES=false` for the next release window. Keep the adapters in source for one rollback window.
6. If a migrated client fails, rollback by setting `ENABLE_COMPATIBILITY_ROUTES=true`; do not restore legacy assignment writes unless the migration ledger and source/target counts are still valid.
7. After the rollback window is clean, delete the adapters and remove the compatibility telemetry middleware.

`COMPATIBILITY_SUNSET_MAX_REQUESTS` is the release acceptance threshold. The default is `0`; a non-zero value must be explicitly approved for a temporary staged rollout.
