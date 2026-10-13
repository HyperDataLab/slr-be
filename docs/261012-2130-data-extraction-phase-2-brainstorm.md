---
type: brainstorm
date: 2026-10-12
status: approved
---

# Brainstorm Report: Phase 2 Data Extraction

## Summary

Phase 2 begins with studies included by Phase 1. A project leader selects a sample extraction template or creates a custom one; two human reviewers independently extract each included paper; AI tools assist but do not act as reviewers or submit official results. The leader agent checks the combined extraction and proposes findings/corrections; the leader finalizes in the web app. JSON is canonical data; Markdown is generated from it.

The agreed delivery sequence is web UI first, MCP/skill second in the same phase. Both clients use one canonical extraction API and the same draft/data model.

## Requirements and Scope

### Expected output

- Canonical JSON extraction records, linked to `paperId` and citation metadata.
- Dynamic extraction fields from the project template; no fixed title/abstract-only schema.
- Both reviewer submissions retained separately, with a separate final consensus record.
- Project-wide JSON output aggregated from canonical records and a readable Markdown output generated from that JSON.

### Acceptance criteria

- Only Phase 1 included papers enter the extraction queue.
- Leader can select a sample template or create a custom template with field types, instructions, and requiredness.
- Two human reviewers submit independently; one reviewer cannot see the other's answers before submission.
- A required field cannot be blank; reviewer must enter a value or explicitly mark it `Not reported`.
- Web AI creates an editable draft. Reviewer edits/accepts and submits in the web app under their Firebase identity.
- MCP is a copilot, not an independent reviewer. Each human reviewer uses a separate agent identity. MCP creates a reviewer-scoped draft; the human finalizes it in the web app.
- After both submissions, the leader agent checks the combined result and proposes findings/corrections. The leader reviews and finalizes in the web app.
- An included paper is complete only after two reviewer submissions, leader check/approval, and no required fields or findings remain pending. Phase 2 completes only when every included `paperId` is complete.
- JSON, Markdown, and CSV show the same approved final values; Markdown/CSV derive from canonical JSON.
- Phase 1, Quality Assessment, and Synthesis are outside scope for this round.
- Giữ toàn bộ UI extraction đang có: assignment, dashboard/workload, reviewer, consensus, AI, grid, comments/audit, reopen, phase start/complete, preview và JSON/Markdown/CSV export; thay implementation phía sau bằng canonical API.
- Direct Extraction Mode currently lets the leader skip consensus; remove that mode and its `Direct` reopen target so every paper follows the two-reviewer gate.

### Non-negotiable boundaries

- Reuse the existing React/TypeScript web app, backend, and MCP project.
- Design backend/API changes as part of this feature; implementation can be split across the existing repos.
- Web UI is the first implementation slice. MCP/skill remains in Phase 2 and follows the shared draft API.
- Do not let an agent impersonate a human or write an official reviewer/leader decision.

## Findings

### Frontend

- React 19, TypeScript, Vite; backend is not in the frontend repository.
- Existing extraction surfaces: `TemplateWizard`, `DataExtractionDashboard`, `DataExtractionReviewerWorkspace`, `DataExtractionConsensusWorkspace`, and `ExtractionGridWorkspace`.
- Frontend calls legacy-style `/data-extraction` and `/data-extraction-processes` routes through `dataExtractionService` and `dataExtractionConductingService`.
- The reviewer UI already exposes `Auto-Extract with AI` and `Ask AI` controls.

### Backend

- Node.js/TypeScript, Express, Firestore, Zod.
- Two extraction API families exist:
  - `/data-extraction` and `/data-extraction-processes`, currently used by the frontend.
  - `/projects/:projectId/extraction`, already mounted and listed as the canonical target in `docs/API_MAPPING_GATE0.md`.
- Both paths write per-paper/per-reviewer records under Firestore `extractionRecords/{reviewerId}`. Existing values are JSON-shaped, but the basic record schema uses untyped `Record<string, any>` and has no template version or consensus record.
- The project-centric extraction route supports basic templates and reviewer records; its flat field model does not cover the richer sections, nested fields, and matrix structures used by the frontend.
- The current conducting routes contain placeholder behavior: dashboard task statuses are hardcoded `todo`, workload is empty, export contains only headers, consensus reads null answers and submit is a no-op, AI returns fixed/empty results, and grid/audit endpoints return empty data.
- Backend project roles are `OWNER`, `LECTURER`, and `REVIEWER`. Current extraction routes do not apply one consistent role policy across the legacy and project-centric API families.
- The backend AI service currently supports screening assistance and Gemini configuration, not extraction. The extraction AI routes are placeholders; they must not be treated as working generation.

### MCP

- The existing MCP server/skill exposes four screening tools. Its project-scoped token identifies an AI agent, and its tasks are separate from human reviewer assignments.
- Current MCP submission records a screening result under the agent task; it cannot submit a human extraction record under a Firebase user identity.
- Open-Science/Claude Science are chat hosts. They do not change the backend identity carried by the MCP token.

## Alternatives Considered

| Approach | Advantages | Costs/Risks | Decision |
|---|---|---|---|
| Per-paper/per-reviewer canonical JSON records, plus separate agent drafts and final consensus | Fits parallel reviewers and existing Firestore record layout; preserves original answers and final result; supports scoped web/MCP drafts. | Requires schema versioning, API consolidation, and real backend workflows. | **Selected** |
| One project-wide JSON document | Directly resembles a single project export; simple conceptual model. | Concurrent updates can overwrite unrelated reviewer changes; harder to isolate access and recover one paper. | Rejected |
| Existing field-level records remain canonical; JSON/Markdown are projections | Least disruptive to current API. | Conflicts with the requirement that JSON is the source of truth. | Rejected unless the requirement changes. |

## Recommended Design

### API and backend ownership

- Consolidate mọi extraction behavior dưới `/projects/:projectId/extraction`, phù hợp `docs/API_MAPPING_GATE0.md`; publish route/DTO/role/error matrix cho template, assignment, reviewer, AI, consensus và tất cả auxiliary surfaces trước FE cutover.
- Use one typed template schema compatible with existing frontend sections, fields, options, nested fields, and matrix values; validate requests with Zod.
- Keep Firestore as the canonical store. Store separate human submissions by paper and reviewer, separate agent drafts linked to one reviewer assignment, and a separate final consensus record. Aggregate project JSON from these records; do not store a single mutable project blob.
- Include `paperId`, citation metadata, template ID/version snapshot, field IDs and typed values, `Not reported` state, evidence coordinates, reviewer identity/timestamp, final values, leader approval, and structured agent findings. Do not store full paper text or hidden model reasoning.
- Enforce role checks for owner/leader, assigned reviewer, and project agent on every read/write. The agent can access only its assigned draft task; the Firebase-authenticated human performs official submit/finalize.

### Template lifecycle

- Dùng BE `Standard Extraction Form` làm built-in sample tiếng Việt: `Tiêu đề nghiên cứu` (required text), `Tác giả` (optional text), `Năm xuất bản` (required integer), `Phát hiện chính` (required text), `Kết luận` (optional text).
- FE preset hiện tại có nhiều section/matrix và không tương đương; thay preset này làm default sample. Giữ project-owned/custom templates đã lưu, gồm rich field types.
- Chọn sample tạo project-owned copy; snapshot/version trước reviewer work; chỉnh một project không đổi sample hay project khác.
- Template IDs follow the BE Standard form: `tpl_${projectId}`; sections `sec_identification_${projectId}` (Thông tin nghiên cứu, order 1) and `sec_findings_${projectId}` (Kết quả chính, order 2); field IDs/orders are specified in Phase 1 plan.

### Web-first workflow

1. After Phase 1, create extraction tasks only for included papers.
2. Leader chooses/creates the template and assigns two human reviewers per paper.
3. Each reviewer works independently. Web AI produces a draft from the selected template and available full text; it does not submit.
4. Reviewer edits/accepts the draft and submits through the Firebase-authenticated web app.
5. After both submissions, the leader AI checks the combined values/evidence and returns structured findings and proposed corrections.
6. Leader accepts/edits the proposal and submits the official consensus in the web app.
7. Backend completion checks prevent a paper or phase from being marked complete while review, required fields, leader approval, or findings remain pending.
8. Export project JSON from canonical records. Generate Markdown from the same approved JSON.

Use the deployment-configured AI provider for real extraction drafts; fail visibly when configuration or full text is unavailable. Do not use fixed or fallback extraction values. Preserve existing AI draft controls only when they call the real draft workflow.

### MCP slice after web UI

- Thêm extraction task/draft/check tools sau web UI; không dùng screening `submit_review_result` cho extraction.
- Tách task namespace bằng `taskKind` immutable do server cấp; screening route chỉ hoàn tất task kind `screening`, extraction routes chỉ ghi draft/check.
- Dùng một project agent identity cho từng human reviewer; mỗi task/draft gắn với đúng human assignment và paper; AI vẫn là copilot.
- Reviewer agent drafts được human finalize trong reviewer workspace; leader agent check được human finalize trong leader workspace.
- Trước MCP write, render toàn bộ structured draft/evidence/scope để user inspect; digest bind đúng payload đang hiển thị. PDF/text là untrusted; yêu cầu evidence.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Legacy API families remain writable through cutover | Old requests can overwrite canonical reviewer records or bypass completion | Harden legacy template tenant checks; apply shared completion guard; server mode switch atomically enables canonical writes and rejects all legacy mutations with `409 API_VERSION_REQUIRED` before writing. |
| Template changes after extraction starts | Stored values can change meaning or become unmappable | Snapshot/version the template and lock the active version during a run. |
| Agent draft crosses reviewer boundaries | Independent extraction is compromised | Separate agent identities and task scopes per human reviewer; enforce scope server-side. |
| Agent output is wrong or paper contains prompt injection | Incorrect research data or unsafe tool use | Draft-only writes, evidence references, untrusted-input handling, human submit/finalize. |
| Current “AI” routes appear functional but return fixed/empty values | Misleading user experience and false confidence | Replace placeholders before enabling controls; never persist fallback extraction values. |
| Current template defaults disagree between BE and FE | Different fields/requiredness could silently change the sample | User selected BE five-field sample as sole default; replace FE preset, preserve saved project/custom templates. |
| Current role requirements differ by API family | Unauthorized read/write or blocked legitimate reviewers | Define one OWNER/LECTURER/REVIEWER policy and apply it to canonical routes; harden legacy mutation routes before cutover. |
| One paper corresponds to multiple reports of one study | Duplicate study-level extraction | Current approved record unit remains Phase 1 `paperId`; link reports to a canonical study only in a separate design if needed. |

## Success Metrics and Validation Criteria

- Every completed included paper has two independent human submissions, a leader agent check, leader approval, and no unresolved required fields/findings.
- No agent-generated draft is treated as an official reviewer or leader submission without a human web-app action.
- A reviewer cannot read another reviewer's draft or original answers before submission.
- Dashboard, reviewer/consensus workspaces, preview, JSON, Markdown, and CSV agree on approved values, citation metadata, and template version.
- A mismatch test preserves both original answers, displays the agent proposal, and records the leader-approved result separately.
- A required field marked `Not reported` is distinct from an accidental blank; accidental blank blocks submission.
- Completion API rejects a phase with any included `paperId` pending.
- MCP task access is limited to the agent identity, project, assigned reviewer, and paper.

## Next Steps and Dependencies

1. Define the versioned template/record schemas and status transitions across backend, frontend, and MCP.
2. Consolidate backend extraction APIs and replace the current placeholder handlers.
3. Implement web-first templates, assignments, reviewer drafts, leader check/consensus, completion, comments/grid/audit/reopen, JSON export, Markdown/CSV projections, dashboard and workload.
4. Add extraction MCP task scopes and skill/tool contracts against the shared API.
5. Add focused tests for included-paper eligibility, reviewer isolation, required-field validation, consensus, and phase completion.

## References

- Cochrane Handbook, Chapter 5: Collecting data — https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-05
- MCP Specification, Tools (2025-11-25): human oversight for tool invocations — https://modelcontextprotocol.io/specification/2025-11-25/server/tools
- Backend `docs/API_MAPPING_GATE0.md` — project-centric target routes for extraction.
- Backend `docs/AI_AGENT_TASK_API_CONTRACT.md` — current external-agent task scope and result contract.

## Decisions Confirmed

- Initial sample: the existing `Standard Extraction Form`, localized into Vietnamese with the same five fields, types, and requiredness.
- Extraction unit: one included `paperId`; grouping multiple reports into one study is out of scope.
- AI provider: use the deployment-configured provider; missing provider configuration/full text must fail visibly, never return placeholder values.
- Full-surface decision: retain and migrate all existing extraction screens/actions except direct mode that skips consensus. Remove that mode and its `Direct` reopen target; keep assignment, dashboard/workload, comments, grid, audit, reopen for reviewers, phase controls, preview and CSV. JSON remains canonical; Markdown/CSV are projections.
- Red-team corrections approved: canonical endpoint matrix, legacy tenant/cutover guards, completion and stale-write protection, immutable MCP task kind, and visible exact-payload confirmation.
- Mẫu chuẩn chốt: BE Standard Extraction Form 5 trường; thay FE preset làm mặc định, không di trú/xóa custom templates.
- Direct mode decision: remove `mode=direct`, leader direct-finalize flow, and `TargetReviewer.Direct`; no paper may bypass two reviewer submissions and leader consensus.
