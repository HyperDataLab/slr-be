---
name: docker-infra-security
description: Review Dockerfiles, Compose files, container deployment settings, and related infrastructure for insecure defaults, secret exposure, excessive privilege, and network exposure.
---

# Docker and Infrastructure Security

Inspect only the infrastructure files in the requested scope. Trace build and runtime settings to deployment context before reporting an issue; distinguish a concrete exposure from a hardening recommendation.

Check:

- Image provenance, pinned versions or digests, unnecessary packages, multi-stage builds, and build cache or artifact exposure.
- Secrets in `ARG`, `ENV`, copied files, build logs, image layers, Compose environment values, or CI configuration.
- Runtime identity and isolation: non-root user, privileged mode, Linux capabilities, read-only filesystem, `no-new-privileges`, mounts, and Docker socket access.
- Network exposure: published ports, host networking, internal service networks, ingress rules, and unnecessary outbound access.
- Resource controls, health checks, temporary storage, `.dockerignore`, and configuration that weakens TLS or certificate verification.
- Kubernetes or infrastructure-as-code settings in scope, including service accounts, RBAC, secrets, public endpoints, and workload privileges.

Use static inspection first. Do not build or run images, pull from registries, deploy infrastructure, or execute cleanup commands unless the user specifically authorizes that operation. Report confirmed exposure separately from defense-in-depth recommendations, with file and line, impact, and a concrete mitigation.

Reference material: [Sentry Docker security guidance](https://github.com/getsentry/skills/blob/main/skills/security-review/infrastructure/docker.md) and [Docker security best practices](https://docs.docker.com/engine/security/).
