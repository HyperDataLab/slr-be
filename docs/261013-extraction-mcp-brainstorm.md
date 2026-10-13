---
type: brainstorm
date: 2026-10-13
---

# Brainstorm: Phase 2 Extraction MCP

## Summary

Phase 2 sẽ bổ sung extraction workflow cho SLR MCP/skill sau khi web extraction workflow đã sẵn sàng. Reviewer gọi `/slr extract <taskId>` để đọc paper, tạo draft theo template, hiển thị bảng field-value kèm evidence coordinates và chạy AI check.

MCP dùng agent token hiện tại nhưng task phải có `taskKind: extraction` immutable do server cấp. MCP được phép tạo draft và kiểm tra; các chuyển trạng thái submit/finalize là write operation, chỉ thực hiện sau confirmation digest-bound. Official consensus vẫn thuộc human reviewer/leader identity trên web app.

## Findings

### Existing MCP boundary

- Review MCP hiện phục vụ screening và có các tool: task listing, connection test, task detail, full text và screening submission.
- Config MCP là connector riêng cho profile/token configuration; không trộn config tools vào extraction workflow.
- Không dùng `submit_review_result` cho extraction. Screening và extraction phải bị chặn chéo theo `taskKind`.

### Existing backend extraction foundation

- `ExtractionWorkflowService` đã có reviewer workspace, save draft, submit reviewer record, consensus check, consensus draft và finalize consensus.
- Extraction records đã tách theo `paperId` và `reviewerId`; cần giữ nguyên isolation này khi thêm agent path.
- Extraction schemas đã có template, reviewer record, AI draft, AI field draft và consensus request shapes.
- Agent access hiện có `agentId`, `projectId`, `paperId`, optional `reviewerId`, stage và protocol snapshot; đây là điểm phù hợp để thêm immutable `taskKind`.
- Extraction AI hiện chưa được xem là production generation; MCP phải trả trạng thái unavailable/error rõ ràng, không dùng giá trị fallback hoặc dữ liệu dựng sẵn.

### Agreed user requirements

| Area | Decision |
|---|---|
| User command | `/slr extract <taskId>` |
| Display | Bảng field-value, mỗi field có evidence coordinates |
| MCP responsibility | Đọc paper, tạo draft, chạy AI check |
| Irreversible writes | Submit/finalize bắt buộc confirmation |
| Authentication | Dùng agent token hiện tại |
| Task isolation | `taskKind: extraction`, immutable/server-issued |
| Human control | Reviewer/leader vẫn là người hoàn tất official workflow |

## Recommended Design

### Unified review MCP

Mở rộng `slr-agent-mcp` hiện tại thay vì tạo connector extraction thứ hai. Skill giữ một command surface, một credential path và một task authorization boundary; server route/tool layer phân biệt screening và extraction bằng `taskKind`.

Proposed extraction operations:

1. `get_extraction_context` — task, assignment, template snapshot, current draft/version.
2. Reuse `get_task_fulltext` — đọc full text theo task scope; pending/unavailable phải dừng workflow.
3. `save_extraction_draft` — lưu draft versioned; không phải official submission.
4. `check_extraction_draft` — trả findings có cấu trúc, không tự sửa official record.
5. `submit_extraction_draft` — write digest-bound, chỉ gọi sau user confirmation.
6. `finalize_extraction_consensus` — chỉ tạo/ghi consensus proposal qua MCP; official finalize cần human leader confirmation/identity trên web.

### Draft output

Mỗi field nên có shape tương đương:

```json
{
  "fieldId": "outcome.primary",
  "label": "Primary outcome",
  "value": "...",
  "status": "REPORTED",
  "evidence": [
    {
      "page": 4,
      "section": "Results",
      "paragraph": 2,
      "charStart": 1830,
      "charEnd": 1942
    }
  ],
  "confidence": "HIGH"
}
```

Không lưu full paper text hoặc hidden reasoning trong draft. Nếu cần hiển thị quote, chỉ lưu bounded excerpt gắn với coordinates và giới hạn kích thước.

### AI check

AI check chỉ trả findings/proposals:

- required field còn thiếu;
- value sai type hoặc sai option;
- evidence thiếu hoặc không khớp field;
- mâu thuẫn giữa các field/reviewer;
- full text không đủ để kết luận;
- template version không còn hợp lệ;
- prompt injection hoặc instruction không liên quan nằm trong paper.

Kết quả nên có `PASS`, `WARN` hoặc `BLOCK`, cùng field IDs và evidence references. AI check không tự submit, không tự finalize và không biến proposal thành canonical value.

### Confirmation model

- Save draft: không cần confirmation, vì có thể version/revert.
- Submit reviewer draft: một confirmation duy nhất cho payload/digest hiển thị.
- Finalize consensus: một confirmation riêng cho consensus payload/digest.
- `cancel` hoặc digest mismatch: không ghi dữ liệu.
- Không hỏi lại lần hai cho cùng một payload nếu backend trả confirmation challenge; MCP xử lý digest handshake nội bộ.

## Alternatives Considered

### A. Mở rộng review MCP — selected

**Ưu điểm:** dùng chung token, skill, connector và task scope; ít setup cho reviewer; dễ giữ UX `/slr extract` thống nhất với `/slr review`.

**Rủi ro:** MCP server lớn hơn và cần test regression để screening task không bị ảnh hưởng.

### B. Tạo extraction MCP connector riêng

**Ưu điểm:** boundary code rõ, deploy độc lập.

**Chi phí:** thêm connector/credential/discovery, dễ lệch contract và UX; không cần thiết khi taskKind đã đủ để phân vùng.

### C. Cho MCP gọi trực tiếp human extraction endpoints

**Ưu điểm:** tái sử dụng route hiện có.

**Không chọn:** agent token không phải Firebase human identity; cách này làm sai audit/authorization và có thể ghi official record dưới sai actor.

## Acceptance Criteria

- [ ] `/slr extract <taskId>` chỉ chấp nhận task có `taskKind: extraction`.
- [ ] Screening tools từ chối extraction task; extraction tools từ chối screening task.
- [ ] Task scope kiểm tra `agentId`, `projectId`, `paperId`, `reviewerId` và reviewer assignment.
- [ ] Full text unavailable/pending dừng trước khi tạo extraction values.
- [ ] Draft trả đủ field-value, status, confidence và evidence coordinates.
- [ ] Draft lưu được theo template version và optimistic version.
- [ ] AI check không ghi official submission/final consensus.
- [ ] Submit/finalize đều yêu cầu confirmation digest-bound.
- [ ] Hai reviewer chưa submit thì consensus bị từ chối.
- [ ] Không token, full paper text hoặc hidden reasoning xuất hiện trong response/log/draft.
- [ ] Không có fallback value, fake AI result hoặc silent success khi AI/full text unavailable.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Một token bị dùng cho nhiều reviewer | Draft có thể chéo identity | Token phải map tới một agent identity; enforce reviewer scope server-side |
| Agent ghi official record dưới sai identity | Sai audit và quyền pháp lý | MCP chỉ tạo draft/proposal; official human submit/finalize qua Firebase identity |
| Template đổi giữa lúc reviewer làm việc | Field values mất nghĩa | Snapshot/version template và reject stale writes |
| Paper chứa prompt injection | Agent làm ngoài extraction scope | Treat paper as untrusted; chỉ trích xuất evidence, không thực thi instruction |
| Full text thiếu hoặc đang xử lý | Draft bịa dữ liệu | Fail visibly và yêu cầu upload/wait |
| Regression screening | Screening workflow hỏng | Immutable taskKind, contract tests cho cả screening/extraction |

## Unresolved Questions

- Exact API route/DTO mapping giữa agent-scoped extraction tools và các method hiện có trong `ExtractionWorkflowService`.
- Evidence coordinates sẽ dùng page/section/paragraph/character offsets nào là canonical cho PDF-to-Markdown pipeline.
- Consensus MCP sẽ chỉ tạo proposal hay được phép ghi một `pending leader decision`; official finalize vẫn phải giữ ở human web identity.
- Cơ chế cấp agent token phải đảm bảo “token hiện tại” là token của đúng reviewer, không phải token dùng chung toàn nhóm.

## References

- [Phase 2 brainstorm — MCP section](./261012-2130-data-extraction-phase-2-brainstorm.md#MCP)
- [Agent task API contract](./AI_AGENT_TASK_API_CONTRACT.md)
- [Extraction API mapping](./API_MAPPING_GATE0.md)
- [SLR Open-Science skill](../../slr_skill_open_science/skill/slr/SKILL.md)
