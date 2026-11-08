# Codex Security Skills Setup

Checked on 2026-11-07 for repository `slr-be` with Codex CLI `0.167.0`.

## Environment and Codex integration

- OS: Windows 10 (`Microsoft Windows 10.0.26300`); shell: Windows PowerShell 5.1.
- Node.js `24.15.0`; npm `12.2.1`; Python `3.14.4`; Git `2.54.0.windows.1`.
- `CODEX_HOME`: `C:\Users\Duyga\.codex`. Existing user skills are in `C:\Users\Duyga\.agents\skills`; system skills are in `C:\Users\Duyga\.codex\skills\.system`.
- Codex discovers repository skills from `.agents/skills/<skill-name>/SKILL.md`. The official Codex loader also supports user skills under `~/.agents/skills` and keeps `$CODEX_HOME/skills` as a legacy location. No global Codex configuration was changed.
- `.gitignore` now allows `.agents/skills` to be versioned while continuing to ignore other `.agents` contents. The skill files remain untracked until staged. No `AGENTS.md` was added or changed.
- The Codex app server has a skill-file watcher. A new session is recommended so its skill catalog is refreshed; a global restart or configuration edit is not expected to be necessary.

## Installed project skills

All skills below are in `.agents/skills/`. Upstream repositories were inspected before installation; scanner or collector commands were not run against this application repository.

| Skill | Source | Purpose | Requirements and verification |
|---|---|---|---|
| `semgrep` | [Trail of Bits](https://github.com/trailofbits/skills/tree/main/plugins/static-analysis/skills/semgrep) | Semgrep SAST orchestration, ruleset selection, SARIF merge, and explicit scan-plan gate. The skill requires telemetry off. | Requires Semgrep CLI, Git, `jq`, `uv`, and Bash. Semgrep and `jq` are missing. Git Bash is installed at `C:\Program Files\Git\bin\bash.exe`; the `bash` command resolves to a WSL relay with no Linux distribution. Not run. Its runner removes its own temporary work directory and clears scan output subdirectories before reuse; select a new output path and review cleanup targets before any scan. |
| `codeql` | [Trail of Bits](https://github.com/trailofbits/skills/tree/main/plugins/static-analysis/skills/codeql) | CodeQL database build, quality checks, data extensions, query suites, and SARIF analysis. | Requires CodeQL CLI, `jq`, `uv`, and Bash. CodeQL and `jq` are missing. Git Bash is available by absolute path. Help-only checks were not possible without CodeQL. |
| `supply-chain-risk-auditor` | [Trail of Bits](https://github.com/trailofbits/skills/tree/main/plugins/supply-chain-risk-auditor/skills/supply-chain-risk-auditor) | Dependency advisory and ecosystem risk review for npm, PyPI, and Go manifests/lockfiles. | Python 3.10+ or `uv`; no extra Python dependencies are declared. Collector and renderer `--help` checks passed. The project copy was modified so `gh_token()` always returns `None`, and the skill prohibits reading or using GitHub credentials. A future audit still sends package names and versions to public registry/advisory APIs, so obtain approval before network collection. |
| `fp-check` | [Trail of Bits](https://github.com/trailofbits/skills/tree/main/plugins/fp-check/skills/fp-check) | Verify a specific security finding as true or false positive using reachability, data flow, and threat-model evidence. | No scanner executable required; uses Codex code-reading tools. |
| `sharp-edges` | [Trail of Bits](https://github.com/trailofbits/skills/tree/main/plugins/sharp-edges/skills/sharp-edges) | Find dangerous API design choices, configuration cliffs, and insecure defaults. | No external executable required. |
| `security-model` | [Sentry](https://github.com/getsentry/skills/tree/main/skills/security-model) | Define or resolve repository trust boundaries, invariants, finding classes, and scoped `SECURITY_MODEL.md` policies. | Python 3.10+ and Git; script has no third-party dependencies. `--help` check passed. The skill requires confirmation before creating or editing a policy. |
| `skill-scanner` | [Sentry](https://github.com/getsentry/skills/tree/main/skills/skill-scanner) | Inspect skill instructions, scripts, permissions, URLs, prompt-injection patterns, and structure. | `uv` and PyYAML; both are available (`uv` installed; PyYAML `6.0.3`). Its static scanner was run on the installed skills. Findings were heuristic matches in documented attack examples, example URLs, and bundled test files; no high-confidence malicious behavior was identified in manual review. |
| `gha-security-review` | [Sentry](https://github.com/getsentry/skills/tree/main/skills/gha-security-review) | Review GitHub Actions for pwn requests, expression injection, credential escalation, workflow supply chain, and AI instruction poisoning in CI. | No dedicated scanner executable required. Heuristic URL matches are mostly attacker-controlled examples and threat references. |
| `api-security-audit` | Custom, based on [Sentry API security guidance](https://github.com/getsentry/skills/blob/main/skills/security-review/references/api-security.md), [authentication](https://github.com/getsentry/skills/blob/main/skills/security-review/references/authentication.md), and [authorization](https://github.com/getsentry/skills/blob/main/skills/security-review/references/authorization.md) | Focused REST/GraphQL audit for JWT validation, authorization, IDOR, CORS, CSRF, injection, SSRF, rate limits, and response exposure. | Read-only Codex skill; no external executable required. Validator and static skill scan passed. |
| `docker-infra-security` | Custom, based on [Sentry Docker security guidance](https://github.com/getsentry/skills/blob/main/skills/security-review/infrastructure/docker.md) and [Docker security docs](https://docs.docker.com/engine/security/) | Review Dockerfiles, Compose, container privileges, secrets, mounts, network exposure, and deployment configuration. | Read-only Codex skill; no external executable required. Validator and static skill scan passed. Docker CLI is available; image scanners are not. |
| `llm-security-review` | Custom, based on [Sentry modern-threat guidance](https://github.com/getsentry/skills/blob/main/skills/security-review/references/modern-threats.md) and [OWASP Top 10 for LLM Applications](https://owasp.org/www-project-top-10-for-large-language-model-applications/) | Review prompt injection, untrusted documents, retrieval poisoning, unsafe tools, and sensitive-data leakage. | Read-only Codex skill; no external executable required. Validator and static skill scan passed. |

## Already available; not reinstalled

- `security-review`: `C:\Users\Duyga\.agents\skills\security-review`, general security review covering trust boundaries, authentication, authorization, validation, secrets, crypto, dependencies, filesystem/process use, and logging.
- `code-review`: `C:\Users\Duyga\.agents\skills\code-review`, correctness, security, and maintainability review. This covers the requested code-quality and bug-detection capability without adding Sentry's overlapping `find-bugs` skill, whose first step requires the unavailable `gh` CLI.
- `pip-audit` executable `2.10.1` is present. Docker CLI is present.

## Candidate repositories and omissions

- `https://github.com/getsentry/skills`: active `main` tree inspected; three non-duplicate upstream skills installed. Its general `security-review` skill was not reinstalled because a same-named user skill already exists; domain-specific API, Docker, and LLM project skills were added from its references instead.
- `https://github.com/trailofbits/skills`: active `main` tree inspected; five upstream skills installed. Semgrep and CodeQL skills include helper scripts, but their scanner executables are not installed.
- `https://github.com/mgiovani/skills`: GitHub returned HTTP 404; no content was installed from it.
- No scanner executables were installed. Semgrep, CodeQL, Trivy, Grype, Gitleaks, Hadolint, Dockle, `jq`, and `gh` are unavailable. Installing these requires separate approval. `npm audit` and the installed `pip-audit` also require network access when run.
- The upstream skill scanner reported expected high/critical pattern matches in its own prompt-injection examples and expected test-file matches in scanner packages. These were manually reviewed as examples/tests, not malicious active instructions. The skills' own test suites were not run.

## Verification performed

- Confirmed all 11 project skill directories contain `SKILL.md` with matching `name` and a `description`.
- Ran Codex's `quick_validate.py` on all 11 skills; all passed. The first Windows run hit a CP1252 decoding error on an upstream Unicode file; retrying with `python -X utf8` passed.
- Ran the skill-scanner on the installed skills. It reports documented adversarial examples and bundled tests as heuristic leads; results were manually reviewed. No repository source was scanned.
- `security-model --help`, supply-chain `collect.py --help`, and `render.py --help` passed. Verified the project supply-chain copy returns no GitHub token.
- `git diff --check` passed. No Semgrep, CodeQL, dependency collector, Docker image scan, or full repository security audit was run.

## How to invoke

Start a new Codex session in this repository, then use a direct skill mention or a plain request that matches its description:

- `$security-review` for broad code security review.
- `$api-security-audit` for REST/GraphQL API controls.
- `$docker-infra-security` for container and deployment configuration.
- `$llm-security-review` for model, retrieval, and agent-tool boundaries.
- `$semgrep` or `$codeql` for SAST after the corresponding CLI dependencies are installed.
- `$supply-chain-risk-auditor` for dependency risk; the collector is unauthenticated and makes public API requests.
- `$fp-check` to verify a specific finding; `$sharp-edges` for insecure defaults; `$gha-security-review` for CI workflows; `$security-model` for repository policy; `$skill-scanner` for skill review.
- `$code-review` for correctness, bug, and maintainability review.

## Recommended audit workflow

1. Confirm the requested scope, assets, deployment exposure, and trust boundaries. Use `$security-model` to resolve existing policy; do not edit policy without confirmation.
2. Review API, Docker, LLM, and CI controls with the focused skills and `$security-review`; trace input to enforcement and data access before reporting.
3. Before SAST, install the missing scanner dependencies with approval. Review the exact target, rulesets, output path, and any cleanup behavior. Keep Semgrep telemetry disabled and honor its explicit scan-plan gate.
4. Use CodeQL only after validating database quality, extraction coverage, and explicit query suites. Treat zero findings as inconclusive until coverage is checked.
5. Run dependency collection only after approval for its network calls. It does not send credentials in this project copy; expect incomplete GitHub repository metadata under unauthenticated rate limits.
6. Validate every proposed finding with `$fp-check`; report confirmed issues separately from deployment questions and hardening recommendations.

This setup did not run the recommended audit workflow.
