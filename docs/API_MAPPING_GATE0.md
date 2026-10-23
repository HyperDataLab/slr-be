# Bảng Ánh Xạ Di Trú API (Gate 0 Endpoint Mapping Table)

**Ngày cập nhật:** 2026-09-29  
**Mục tiêu:** Ánh xạ 33 frontend service files (`slr-fe/src/services`) sang RESTful API chuẩn của `slr-be` (`/api/projects/:projectId/...`) và ghi nhận việc hoàn tất chuyển đổi khỏi các route process legacy.

---

## 1. Chuẩn Hóa Response Envelope & Error Format

Tất cả các endpoint `slr-be` trả về định dạng chuẩn:

```typescript
export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}
```

---

## 2. Chuẩn Hóa Canonical URLs (Project-Centric 1-1)

| Phân hệ (Domain) | URL Cũ (Legacy / có processId) | Canonical URL Chuẩn (New) |
| :--- | :--- | :--- |
| **Workspace Tổng quan** | `/projects/:projectId/processes/:processId` | `/projects/:projectId` |
| **Phase 1: Identification** | `/projects/:projectId/processes/:processId/identification/:id` | `/projects/:projectId/identification` |
| **Phase 2: Screening** | `/projects/:projectId/processes/:processId/screening/:id` | `/projects/:projectId/screening` |
| **Full-Text Screening** | `/projects/:projectId/processes/:processId/full-text-screening/:id` | `/projects/:projectId/screening/full-text` |
| **Phase 3: QA** | `/projects/:projectId/processes/:processId/quality-assessment/:id` | `/projects/:projectId/quality-assessment` |
| **Phase 4: Extraction** | `/projects/:projectId/processes/:processId/extraction` | `/projects/:projectId/extraction` |
| **Extraction Grid** | `/projects/:projectId/processes/:processId/extraction/grid` | `/projects/:projectId/extraction/grid` |
| **Phase 5: Synthesis** | `/projects/:projectId/processes/:processId/synthesis/*` | `/projects/:projectId/synthesis/*` |
| **Phase 6: PRISMA Report** | `/projects/:projectId/processes/:processId/prisma-report` | `/projects/:projectId/prisma-report` |

---

## 3. Bảng Ánh Xạ Chi Tiết 33 Frontend Services

| STT | Frontend Service File | Endpoint Cũ (FE đang gọi) | Endpoint Mới (slr-be RESTful) | Ghi chú di trú |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `authService.ts` | `/auth/login`, `/auth/refresh`, `/auth/logout` | `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout` | Giữ nguyên, đã chuẩn hóa |
| 2 | `userService.ts` | `/users/me`, `/users/profile` | `/api/users/me`, `/api/users/profile` | Giữ nguyên |
| 3 | `projectService.ts` | `/projects`, `/projects/:id` | `/api/projects`, `/api/projects/:projectId` | Giữ nguyên, chuẩn hóa types |
| 4 | `reviewProcessService.ts` | `/review-processes/...` | `/api/projects/:projectId` | Gộp vào `projectService` do mô hình 1-1 |
| 5 | `coreAndGovernanceService.ts` | `/core-govern/review-needs/...` | `/api/projects/:projectId/protocol` | Chuyển thành sub-collection protocol |
| 6 | `selectionCriteriaService.ts` | `/selection-criteria/...` | `/api/projects/:projectId/protocol` | Tích hợp vào Protocol criteria |
| 7 | `paperService.ts` | `/papers/...` | `/api/projects/:projectId/papers/...` | Bổ sung `:projectId` prefix |
| 8 | `candidatePaperService.ts` | `/candidate-papers/...` | `/api/projects/:projectId/papers` | Paper status `IMPORTED` thay cho Candidate |
| 9 | `paperPoolService.ts` | `/paper-pool/...` | `/api/projects/:projectId/papers` | Lấy paper theo status và filter |
| 10 | `paperImportService.ts` | `/paper-import/batch` | `/api/projects/:projectId/papers/import-batch` | Tích hợp batch import vào `papers` |
| 11 | `importBatchService.ts` | `/import-batches/...` | `/api/projects/:projectId/papers/batches` | Quản lý lô nhập bài báo |
| 12 | `deduplicationService.ts` | `/deduplication/run` | `/api/projects/:projectId/deduplication/run` | Gọi trực tiếp deduplication module |
| 13 | `studySelectionService.ts` | `/study-selection/:processId/...` | `/api/projects/:projectId/screening/...` | Chuyển toàn bộ sang screening module |
| 14 | `exclusionReasonLibraryService.ts` | `/exclusion-reasons/...` | `/api/projects/:projectId/protocol/exclusion-reasons` | Lưu trong protocol criteria |
| 15 | `qualityAssessmentService.ts` | `/quality-assessment/...` | `/api/projects/:projectId/quality/...` | Chuyển toàn bộ sang quality module |
| 16 | `studySelectionChecklistTemplateService.ts`| `/checklist-templates/...` | `/api/projects/:projectId/quality/templates` | Quản lý checklist template QA |
| 17 | `studySelectionChecklistSubmissionService.ts`| `/checklist-submissions/...` | `/api/projects/:projectId/quality/submissions`| Lưu điểm đánh giá checklist |
| 18 | `checklistService.ts` | `/checklists/...` | `/api/projects/:projectId/quality/templates` | Gộp chung vào Quality Template |
| 19 | `dataExtractionService.ts` | `/data-extraction/...` | `/api/projects/:projectId/extraction/...` | Chuyển toàn bộ sang extraction module |
| 20 | `dataExtractionConductingService.ts` | `/data-extraction/records/...` | `/api/projects/:projectId/extraction/records/...` | Quản lý từng bản ghi trích xuất |
| 21 | `dataExtractionProcessService.ts` | `/data-extraction/process/...`| `/api/projects/:projectId/extraction` | Quản lý tiến độ trích xuất |
| 22 | `synthesisExecutionService.ts` | `/synthesis/...` | `/api/projects/:projectId/synthesis/...` | Chuyển toàn bộ sang synthesis module |
| 23 | `prismaReportService.ts` | `/prisma-reports/...` | `/api/projects/:projectId/prisma/...` | Live calculation + snapshot |

### PRISMA 2020 writing exports

- `GET /api/projects/:projectId/prisma/writing-export.json` downloads the `slr-prisma-writing-v1` handoff with flow counts, included studies, full-text exclusions, and unresolved reporting fields.
- `GET /api/projects/:projectId/prisma/flow-diagram.docx` downloads the PRISMA 2020 new-review flow diagram and a publication completion note.
- `PATCH /api/projects/:projectId/prisma/sources/:sourceId/classification` accepts `{ "group": "DATABASES_AND_REGISTERS" | "OTHER_METHODS" }` for an OWNER/LECTURER. The source grouping is used by later exports; unclassified imports remain explicitly counted until classified.
- Export routes require project membership. The export marks report/study counts and automation removals unavailable; skipped import records are counted under other pre-screening removals.
| 24 | `searchExecutionService.ts` | `/search-executions/...` | `/api/projects/:projectId/search/executions` | Lưu lịch sử search query |
| 25 | `searchSourceService.ts` | `/search-sources/...` | `/api/projects/:projectId/search/sources` | Nguồn tìm kiếm (Semantic Scholar,...) |
| 26 | `masterSourceService.ts` | `/master-sources/...` | `/api/master-sources` | Dành cho Admin quản lý nguồn |
| 27 | `aiProjectSetupService.ts` | `/ai-setup/...` | `/api/projects/:projectId/ai/config` | Cấu hình Gemini / LLM provider |
| 28 | `notificationService.ts` | `/notifications/...` | `/api/notifications/...` | Giữ nguyên |
| 29 | `auditLogService.ts` | `/audit-logs/...` | `/api/projects/:projectId/audit` | Chuyển vào audit sub-collection |
| 30 | `invitationService.ts` | `/invitations/...` | `/api/projects/:projectId/members/invite` | Tích hợp vào project members |
| 31 | `paperStatisticsService.ts` | `/paper-statistics/...` | `/api/projects/:projectId/papers/statistics` | Thống kê số lượng bài báo |
| 32 | `identificationProcessService.ts`| `/identification-processes/...`| `/api/projects/:projectId/papers/statistics` | Đồng bộ vào Paper Pool status |
| 33 | `signalrClient.ts` | `/hubs/notification` | **LOẠI BỎ (GỠ BỎ)** | Thay thế bằng TanStack Query Polling |

---

## 4. Hướng Dẫn Di Trú (Migration Rules)

1. Mọi service method phải nhận `projectId` làm tham số bắt buộc đầu tiên.
2. Không truyền `processId` trong body hoặc query params; dùng `projectId` làm định danh thống nhất.
3. Sử dụng helper `api.get<ApiResponse<T>>()` và bóc tách `response.data.data` nhất quán.

## 5. Data Extraction API (Phase 1)

Canonical routes mount at `/api/projects/:projectId/extraction`. Firebase identity is required; project membership is checked server-side. Record, consensus, comment, grid-cell and template-update writes use expected versions; stale versions return `409` with the applicable stale-version code. Phase start/complete accept `expectedVersion` for stale-version checking.
| Method and path | Access | Contract |
|---|---|---|
| `GET /templates` | Project member | Returns `{templates}`; creates the project copy of the Vietnamese five-field Standard Extraction Form if absent, without replacing custom templates. |
| `POST /templates` | OWNER/LECTURER | Creates a typed section/field template and immutable version 1. |
| `PUT /templates/:templateId` | OWNER/LECTURER | Requires `expectedVersion`; stale writes return `409 STALE_TEMPLATE_VERSION`. |
| `POST /templates/:templateId/clone` | OWNER/LECTURER | Creates an independent project-owned template at version 1. |
| `DELETE /templates/:templateId` | OWNER/LECTURER | Deletes only within the project; returns `409 TEMPLATE_IN_USE` while assigned. |
| `GET /papers?pageNumber=&pageSize=&search=` | Project member | Includes only `INCLUDED` papers; REVIEWER sees only assigned papers. |
| `PUT /papers/:paperId/assignment` | OWNER/LECTURER | Requires `{reviewerIds: [uid, uid], templateId}`; both UIDs must be distinct project REVIEWER members. |
| `GET /papers/:paperId/reviewer` | Assigned REVIEWER | Returns the assigned template snapshot and only that reviewer’s record. |

Templates use the FE numeric `sectionType`/`fieldType` contract, nested fields, options and matrix columns. Records remain at `/projects/{projectId}/papers/{paperId}/extractionRecords/{reviewerUid}`; values/evidence are merged without deleting unrelated legacy values.

Các route process legacy đã được gỡ sau caller audit Phase 3. `/api/data-extraction*` không còn được mount; request cũ trả `404`, không có adapter hoặc dual-write. Template CRUD, assignment, lifecycle, reviewer workspace/submission và export chỉ dùng canonical project route.

## 6. Data Extraction API (Phase 2 Workflow)

Các route canonical được mount tại `/api/projects/:projectId/extraction`. Firebase identity và project role được kiểm tra server-side. OWNER/LECTURER là nhóm leader; REVIEWER chỉ đọc/ghi bản ghi và thread nhận xét của chính mình được phân công. Các mutation record, consensus, comment, grid và reopen yêu cầu `expectedVersion`; phase start/complete nhận `expectedVersion` tùy chọn để kiểm tra phiên bản.

| Method and path | Access | Contract |
|---|---|---|
| `GET /dashboard`, `GET /workload` | Project member | Dashboard chỉ gồm paper `INCLUDED`; reviewer chỉ thấy paper được phân công và workload của chính họ. |
| `PUT /papers/:paperId/reviewer/draft`, `POST /papers/:paperId/reviewer/submit` | Assigned REVIEWER | Lưu draft hoặc submit bản ghi độc lập của reviewer; dùng `expectedVersion` và `templateVersion`. Submit kiểm tra giá trị bắt buộc; giá trị bắt buộc trống bị từ chối, trừ khi khai báo rõ `{isNotReported: true}`. |
| `POST /papers/:paperId/ai-draft`, `POST /papers/:paperId/fields/:fieldId/ai-draft` | Project member | Trả đề xuất AI có thể chỉnh sửa, không tự ghi vào record. Nguồn full text chỉ chấp nhận URL HTTPS Cloudinary, không theo redirect; full text và reasoning không được lưu. |
| `GET /papers/:paperId/consensus` | OWNER/LECTURER | Trả submissions và leader draft sau khi cả hai reviewer đã submit; nếu thiếu submission trả `409 CONSENSUS_SUBMISSIONS_REQUIRED`. |
| `POST /consensus/check`, `PUT /consensus/draft`, `POST /consensus/finalize` | OWNER/LECTURER | Kiểm tra disagreement, lưu draft findings/values, rồi finalize. Check đối chiếu submission versions; finalize cần consensus version hiện tại, giá trị bắt buộc hợp lệ và không còn finding `PENDING`. |
| `GET/POST /papers/:paperId/fields/:fieldId/comments` | GET: member; POST: assigned REVIEWER | Reviewer đọc/ghi thread của mình; leader đọc các thread sau khi cả hai đã submit. POST chỉ cho draft/reopened reviewer record và hỗ trợ expected thread version. |
| `GET /grid`, `PUT /grid/cells` | GET: member; PUT: OWNER/LECTURER | Đọc grid và cập nhật cell với expected record version. |
| `GET /audit-logs` | Project member | Trả extraction audit entries; reviewer chỉ thấy event do chính họ thực hiện. |
| `POST /papers/:paperId/reopen` | OWNER/LECTURER | Mở lại consensus đã hoàn tất theo reviewer1/reviewer2/both; lưu bản consensus hoàn tất vào version archive. |
| `POST /phase/start`, `POST /phase/complete` | OWNER/LECTURER | Phase completion kiểm tra tất cả paper `INCLUDED`: assignment có hai reviewer đã submit, consensus hoàn tất với giá trị hợp lệ, và không còn finding `PENDING`. |
| `GET /export/preview`, `GET /export?format=json\|markdown\|csv` | OWNER/LECTURER | Preview và mọi định dạng export dùng chung projection chỉ lấy canonical consensus `COMPLETED`; JSON có schema `slr-extraction-json-v1`. |

**Chuyển đổi legacy:** Caller audit FE xác nhận không còn `dataExtractionProcessService`, `/data-extraction*`, `processId` extraction route hoặc direct-mode mutation. Functional process routes đã bị xóa; stale tabs phải refresh và không thể ghi dữ liệu qua API cũ.
