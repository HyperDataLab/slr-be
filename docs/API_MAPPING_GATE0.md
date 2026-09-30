# Bảng Ánh Xạ Di Trú API (Gate 0 Endpoint Mapping Table)

**Ngày cập nhật:** 2026-09-29  
**Mục tiêu:** Ánh xạ toàn bộ 33 frontend service files (`slr-fe/src/services`) sang RESTful API chuẩn của `slr-be` (`/api/projects/:projectId/...`) và loại bỏ hoàn toàn các route legacy của C# ASP.NET Core.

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
