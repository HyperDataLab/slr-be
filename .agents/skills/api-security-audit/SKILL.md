---
name: api-security-audit
description: Audit REST or GraphQL APIs for authentication, authorization, tenant isolation, injection, CORS, rate-limit, SSRF, and data exposure weaknesses.
---

# API Security Audit

Review only the API or change the user asked about. Trace each finding through its route, middleware, service, and data access path; do not infer exploitability from route names or patterns alone.

Check:

- Authentication and token validation: signature algorithm allowlist, issuer, audience, expiry, key rotation, and failure behavior.
- Authorization: role and scope checks on every operation; object and tenant ownership in queries; IDOR and privilege escalation paths.
- Input and output: schema validation, mass assignment, injection, unsafe deserialization, response filtering, and sensitive error details.
- Browser-facing controls: CORS allowlists, credentialed origins, CSRF protections for cookie sessions, and security headers.
- Abuse resistance: per-user and per-IP limits, pagination bounds, upload limits, expensive query controls, and replay/idempotency behavior.
- Outbound requests and callbacks: SSRF controls, URL and redirect validation, DNS/IP restrictions where relevant, and webhook signature checks.
- API-specific behavior: versioning, cache visibility, method handling, and consistent authorization across alternate routes and batch endpoints.

Confirm a suspected issue with the actual caller-controlled input, applicable middleware, and relevant tests or safe reproduction. Report the route and method, source location, attacker preconditions, impact, evidence, and a concrete fix. Separate confirmed findings from deployment questions. Do not make changes or send live requests unless the user asks and authorizes them.

Reference material: [Sentry security review API guidance](https://github.com/getsentry/skills/blob/main/skills/security-review/references/api-security.md), [authentication](https://github.com/getsentry/skills/blob/main/skills/security-review/references/authentication.md), and [authorization](https://github.com/getsentry/skills/blob/main/skills/security-review/references/authorization.md).
