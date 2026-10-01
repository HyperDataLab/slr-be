# 📦 Hướng dẫn Seed / Revert Dữ liệu Dự án SLR

> **Dành cho AI hoặc developer** muốn tạo lại (seed) hoặc phục hồi (revert) toàn bộ dữ liệu của một dự án SLR đã nghiên cứu xong vào hệ thống, sao cho tương thích đầy đủ với tất cả chức năng của SRSS.

---

## 1. Tổng quan Cấu trúc Firestore

Toàn bộ dữ liệu một dự án SLR nằm trong **một cây duy nhất** trên Firestore theo cấu trúc phân cấp sau:

```
Firestore
│
├── users/{userId}                          ← Tài khoản người dùng
│
├── exclusionReasonLibraries/{id}           ← Thư viện lý do loại trừ (dùng chung toàn hệ thống)
│
├── auditLogs/{id}                          ← Audit log gốc (toàn hệ thống)
│
└── projects/{projectId}                    ← Root của dự án
    ├── members/{userId}                    ← Thành viên dự án
    ├── protocol/main                       ← Đề cương nghiên cứu (1 document duy nhất)
    ├── searchSources/{sourceId}            ← Nguồn tìm kiếm
    ├── importBatches/{batchId}             ← Lô nhập bài báo
    ├── papers/{paperId}                    ← Bài báo
    │   ├── screeningDecisions/{decisionId} ← Quyết định sàng lọc
    │   ├── qualityAssessments/{reviewerId} ← Đánh giá chất lượng
    │   └── extractionRecords/{reviewerId}  ← Dữ liệu trích xuất
    ├── reviewProcessPapers/{paperId}       ← Bài báo được phân công vào quy trình
    ├── qualityTemplates/{templateId}       ← Mẫu đánh giá chất lượng
    ├── studySelectionChecklistTemplates/{id} ← Mẫu checklist sàng lọc
    ├── synthesisThemes/{themeId}           ← Chủ đề tổng hợp
    ├── prismaReports/{reportId}            ← Báo cáo PRISMA snapshot
    ├── filterSettings/{filterId}           ← Bộ lọc đã lưu
    ├── aiSetup/details                     ← Cấu hình AI Setup
    └── auditLogs/{id}                      ← Audit log theo dự án
```

---

## 2. Thứ tự Seed Dữ liệu (Quan trọng!)

Phải seed **đúng thứ tự** vì các collection sau phụ thuộc collection trước:

```
1. users                     ← Phải có trước khi tạo project
2. projects                  ← Document gốc của dự án
3. projects/members          ← Phải có project mới tạo được member
4. projects/protocol/main    ← Cấu hình đề cương
5. projects/searchSources    ← Nguồn tìm kiếm
6. projects/importBatches    ← Lô nhập (tham chiếu trong papers)
7. projects/papers           ← Toàn bộ bài báo
8. projects/reviewProcessPapers ← Phân công bài vào quy trình
9. projects/papers/screeningDecisions ← Quyết định sàng lọc
10. projects/papers/qualityAssessments ← Đánh giá chất lượng
11. projects/papers/extractionRecords  ← Dữ liệu trích xuất
12. projects/qualityTemplates          ← Mẫu QA
13. projects/synthesisThemes           ← Chủ đề tổng hợp
14. projects/prismaReports             ← Báo cáo PRISMA snapshot
15. auditLogs (gốc + subcollection)    ← Ghi log
16. exclusionReasonLibraries           ← Thư viện lý do loại (toàn hệ thống)
```

---

## 3. Schema chi tiết từng Collection

### 3.1 `users/{userId}`
```json
{
  "uid": "user_leader_001",
  "email": "leader@example.com",
  "displayName": "Nguyễn Văn Leader",
  "fullName": "Nguyễn Văn Leader",
  "username": "leader001",
  "photoURL": "",
  "globalRole": "USER",
  "isActive": true,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```
> **Lưu ý:** Trường `globalRole` chỉ nhận 2 giá trị: `"ADMIN"` (quản trị toàn hệ thống) hoặc `"USER"`.

---

### 3.2 `projects/{projectId}`
```json
{
  "id": "proj_slr_example_2026",
  "name": "Tên dự án SLR (VD: AI trong Giáo dục)",
  "description": "Mô tả mục tiêu nghiên cứu tổng thể",
  "domain": "Lĩnh vực nghiên cứu (VD: Computer Science / Education)",
  "status": "COMPLETED",
  "ownerId": "user_leader_001",
  "memberUserIds": ["user_leader_001", "user_reviewer_001", "user_reviewer_002"],
  "startDate": "2026-01-10T00:00:00.000Z",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-06-30T00:00:00.000Z"
}
```

**Giá trị hợp lệ cho `status`:**
| Giá trị | Ý nghĩa |
|---|---|
| `PLANNING` | Đang lập kế hoạch, chưa bắt đầu |
| `IDENTIFICATION` | Đang thu thập bài báo |
| `SCREENING` | Đang trong giai đoạn sàng lọc |
| `EXTRACTION` | Đang trích xuất dữ liệu |
| `SYNTHESIS` | Đang tổng hợp |
| `COMPLETED` | Đã hoàn thành |

> ⚠️ **`memberUserIds`** phải là mảng chứa UID của **tất cả** thành viên (kể cả owner), vì hệ thống dùng field này để truy vấn `array-contains`.

---

### 3.3 `projects/{projectId}/members/{userId}`
```json
{
  "userId": "user_reviewer_001",
  "role": "REVIEWER",
  "email": "reviewer1@example.com",
  "fullName": "Trần Thị Reviewer",
  "joinedAt": "2026-01-05T00:00:00.000Z",
  "updatedAt": "2026-01-05T00:00:00.000Z"
}
```

**Giá trị hợp lệ cho `role` trong dự án:**
| Giá trị | Ý nghĩa |
|---|---|
| `OWNER` | Chủ dự án (toàn quyền) |
| `LECTURER` | Giảng viên / Quản lý (phân công, cấu hình) |
| `REVIEWER` | Người đánh giá (sàng lọc, trích xuất) |

> ⚠️ Owner của project bắt buộc phải có một entry trong `members` với `role: "OWNER"`.

---

### 3.4 `projects/{projectId}/protocol/main`
```json
{
  "researchQuestions": [
    {
      "id": "rq1",
      "code": "RQ1",
      "question": "Câu hỏi nghiên cứu 1?",
      "rationale": "Giải thích lý do đặt câu hỏi này"
    },
    {
      "id": "rq2",
      "code": "RQ2",
      "question": "Câu hỏi nghiên cứu 2?",
      "rationale": "..."
    }
  ],
  "pico": {
    "population": ["Đối tượng nghiên cứu", "Sinh viên đại học"],
    "intervention": ["Phương pháp / Công nghệ áp dụng"],
    "comparison": ["So sánh với phương pháp truyền thống"],
    "outcome": ["Kết quả kỳ vọng đo lường được"],
    "context": ["Bối cảnh thực hiện nghiên cứu"]
  },
  "inclusionCriteria": [
    { "id": "ic1", "code": "IC1", "description": "Bài báo đồng đánh giá từ 2020 đến nay" },
    { "id": "ic2", "code": "IC2", "description": "Có kết quả thực nghiệm rõ ràng" }
  ],
  "exclusionCriteria": [
    { "id": "ec1", "code": "EC1", "description": "Bài báo không phải tiếng Anh" },
    { "id": "ec2", "code": "EC2", "description": "Bài ngắn dưới 4 trang, không có thực nghiệm" }
  ],
  "updatedAt": "2026-01-15T00:00:00.000Z"
}
```

---

### 3.5 `projects/{projectId}/searchSources/{sourceId}`
```json
{
  "sourceId": "src_001",
  "projectId": "proj_slr_example_2026",
  "masterSourceId": "master_ieee",
  "name": "IEEE Xplore",
  "url": "https://ieeexplore.ieee.org",
  "strategies": [
    "\"machine learning\" AND \"education\" AND (\"student\" OR \"learning outcomes\")"
  ],
  "createdAt": "2026-01-10T00:00:00.000Z",
  "updatedAt": "2026-01-10T00:00:00.000Z"
}
```

---

### 3.6 `projects/{projectId}/importBatches/{batchId}`
```json
{
  "id": "batch_001",
  "projectId": "proj_slr_example_2026",
  "sourceId": "src_001",
  "sourceName": "IEEE Xplore",
  "sourceType": "FILE_UPLOAD",
  "totalRecords": 150,
  "importedRecords": 148,
  "duplicateRecords": 2,
  "skippedRecords": 0,
  "status": "COMPLETED",
  "createdBy": "user_leader_001",
  "createdAt": "2026-01-12T00:00:00.000Z"
}
```

---

### 3.7 `projects/{projectId}/papers/{paperId}` ← ⭐ Collection quan trọng nhất

```json
{
  "id": "paper_001",
  "projectId": "proj_slr_example_2026",
  "title": "Machine Learning in Education: A Systematic Review",
  "normalizedTitle": "machine learning in education a systematic review",
  "abstract": "Tóm tắt nội dung bài báo...",
  "authors": ["Nguyen Van A", "Tran Thi B"],
  "doi": "10.1109/example.2024.001",
  "normalizedDoi": "10.1109/example.2024.001",
  "year": 2024,
  "journal": "IEEE Transactions on Education",
  "source": "SEMANTIC_SCHOLAR",
  "sourceId": "semantic_12345",
  "importBatchId": "batch_001",
  "status": "INCLUDED",
  "isDuplicate": false,
  "duplicateOfPaperId": null,
  "isConflict": false,
  "conflictResolvedBy": null,
  "pdfUrl": "https://storage.googleapis.com/.../paper_001.pdf",
  "pdf": {
    "storagePath": "slr-system/projects/proj_slr_example_2026/papers/paper_001.pdf",
    "fileName": "paper_001.pdf",
    "sizeBytes": 1048576,
    "uploadedAt": "2026-02-01T00:00:00.000Z",
    "processingStatus": "PROCESSED",
    "grobidExtracted": true
  },
  "createdAt": "2026-01-15T00:00:00.000Z",
  "updatedAt": "2026-03-01T00:00:00.000Z"
}
```

**Giá trị hợp lệ cho `status` của bài báo:**
| Giá trị | Ý nghĩa | Điều kiện chuyển sang |
|---|---|---|
| `IMPORTED` | Mới nhập vào, chưa xử lý | Sau khi import |
| `DUPLICATE` | Bị xác định là trùng lặp | Sau deduplication |
| `SCREENING_TITLE_ABSTRACT` | Đang sàng lọc Title/Abstract | Sau deduplication (non-duplicate) |
| `SCREENING_FULL_TEXT` | Đang sàng lọc Full-text | Khi 2 reviewer cùng Include ở vòng 1 |
| `EXCLUDED` | Bị loại | Khi 2 reviewer cùng Exclude (hoặc Lead giải quyết) |
| `INCLUDED` | Được chọn vào nghiên cứu | Khi 2 reviewer cùng Include ở vòng Full-text |

**Giá trị hợp lệ cho `source`:** `MANUAL`, `SEMANTIC_SCHOLAR`, `CROSSREF`, `FILE_UPLOAD`

---

### 3.8 `projects/{projectId}/reviewProcessPapers/{paperId}`

> Collection này đánh dấu bài báo nào đã được **phân công vào quy trình review**. Chỉ những bài có trong đây mới hiển thị trong các màn hình sàng lọc / trích xuất.

```json
{
  "paperId": "paper_001",
  "projectId": "proj_slr_example_2026",
  "reviewProcessId": "rp_proj_slr_example_2026",
  "status": "ASSIGNED",
  "assignedBy": "user_leader_001",
  "assignedAt": "2026-01-20T00:00:00.000Z",
  "updatedAt": "2026-01-20T00:00:00.000Z"
}
```

> ⚠️ **`reviewProcessId`** = `"rp_"` + `projectId`. VD: project `proj_abc` thì `reviewProcessId = "rp_proj_abc"`.

---

### 3.9 `projects/{projectId}/papers/{paperId}/screeningDecisions/{decisionId}`

> Mỗi quyết định của 1 reviewer cho 1 bài báo ở 1 vòng là 1 document riêng.
> `decisionId` thường = `"{reviewerId}_{stage}"`.

```json
{
  "id": "user_reviewer_001_TITLE_ABSTRACT",
  "projectId": "proj_slr_example_2026",
  "paperId": "paper_001",
  "reviewerId": "user_reviewer_001",
  "stage": "TITLE_ABSTRACT",
  "decision": "INCLUDE",
  "exclusionReasonId": null,
  "comment": "Bài liên quan trực tiếp đến RQ1, đủ điều kiện",
  "createdAt": "2026-02-01T00:00:00.000Z",
  "updatedAt": "2026-02-01T00:00:00.000Z"
}
```

**Giá trị hợp lệ:**
- `stage`: `"TITLE_ABSTRACT"` hoặc `"FULL_TEXT"`
- `decision`: `"INCLUDE"`, `"EXCLUDE"`, hoặc `"UNCERTAIN"`
- `exclusionReasonId`: ID từ collection `exclusionReasonLibraries` (bắt buộc khi `decision = "EXCLUDE"`)

---

### 3.10 `projects/{projectId}/papers/{paperId}/qualityAssessments/{reviewerId}`

```json
{
  "id": "user_reviewer_001",
  "projectId": "proj_slr_example_2026",
  "paperId": "paper_001",
  "reviewerId": "user_reviewer_001",
  "templateId": "tmpl_qa_001",
  "scores": {
    "criterion_1": { "score": 2, "comment": "Phương pháp rõ ràng" },
    "criterion_2": { "score": 1, "comment": "Thiếu mô tả đối tượng" },
    "criterion_3": { "score": 2, "comment": "Kết quả có thể tái lập" }
  },
  "totalScore": 5,
  "createdAt": "2026-04-01T00:00:00.000Z",
  "updatedAt": "2026-04-01T00:00:00.000Z"
}
```

---

### 3.11 `projects/{projectId}/papers/{paperId}/extractionRecords/{reviewerId}`

```json
{
  "id": "user_reviewer_001",
  "projectId": "proj_slr_example_2026",
  "paperId": "paper_001",
  "reviewerId": "user_reviewer_001",
  "templateId": "tmpl_ext_001",
  "values": {
    "field_title": "Machine Learning in Education",
    "field_year": 2024,
    "field_method": "Supervised Learning",
    "field_sample_size": "500 students",
    "field_outcome": "20% improvement in test scores",
    "field_limitations": "Single institution, short duration"
  },
  "status": "SUBMITTED",
  "createdAt": "2026-05-01T00:00:00.000Z",
  "updatedAt": "2026-05-01T00:00:00.000Z"
}
```

---

### 3.12 `projects/{projectId}/qualityTemplates/{templateId}`

```json
{
  "id": "tmpl_qa_001",
  "projectId": "proj_slr_example_2026",
  "name": "Bộ tiêu chí đánh giá Risk of Bias (Mixed Methods)",
  "criteria": [
    {
      "id": "criterion_1",
      "question": "Phương pháp nghiên cứu có được mô tả rõ ràng không?",
      "description": "Đánh giá mức độ rõ ràng trong thiết kế nghiên cứu",
      "maxScore": 2,
      "weight": 1.0
    },
    {
      "id": "criterion_2",
      "question": "Mẫu nghiên cứu có được xác định và đặc trưng phù hợp không?",
      "description": "Đánh giá tính đại diện của mẫu",
      "maxScore": 2,
      "weight": 1.0
    },
    {
      "id": "criterion_3",
      "question": "Kết quả có thể được tái lập bởi nhóm nghiên cứu khác không?",
      "description": "Đánh giá tính tái lập của nghiên cứu",
      "maxScore": 2,
      "weight": 1.5
    }
  ],
  "createdAt": "2026-01-20T00:00:00.000Z"
}
```

---

### 3.13 `projects/{projectId}/synthesisThemes/{themeId}`

```json
{
  "id": "theme_001",
  "projectId": "proj_slr_example_2026",
  "researchQuestionId": "rq1",
  "title": "Tác động của AI đến kết quả học tập",
  "description": "Tổng hợp các bằng chứng về việc AI cải thiện điểm số, tốc độ học...",
  "evidence": [
    {
      "id": "ev_001",
      "paperId": "paper_001",
      "excerpt": "AI-assisted tutoring improved test scores by 20% on average",
      "findingSummary": "Hệ thống gia sư AI nâng điểm trung bình 20%",
      "createdAt": "2026-06-01T00:00:00.000Z"
    },
    {
      "id": "ev_002",
      "paperId": "paper_003",
      "excerpt": "Students using adaptive learning platforms showed 35% faster concept mastery",
      "findingSummary": "Học viên dùng nền tảng thích nghi học nhanh hơn 35%",
      "createdAt": "2026-06-02T00:00:00.000Z"
    }
  ],
  "createdAt": "2026-06-01T00:00:00.000Z",
  "updatedAt": "2026-06-15T00:00:00.000Z"
}
```

---

### 3.14 `projects/{projectId}/prismaReports/{reportId}`

```json
{
  "id": "prisma_snap_001",
  "projectId": "proj_slr_example_2026",
  "version": 1,
  "generatedBy": "user_leader_001",
  "generatedAt": "2026-06-30T00:00:00.000Z",
  "notes": "Báo cáo PRISMA lần 1 - Kết thúc giai đoạn sàng lọc",
  "statistics": {
    "recordsIdentified": 450,
    "duplicatesRemoved": 45,
    "recordsScreenedTitleAbstract": 405,
    "recordsExcludedTitleAbstract": 250,
    "reportsSoughtForRetrieval": 155,
    "reportsNotRetrieved": 12,
    "reportsAssessedForEligibility": 143,
    "reportsExcludedFullText": 68,
    "studiesIncluded": 75
  }
}
```

---

### 3.15 `exclusionReasonLibraries/{id}` ← Collection dùng chung toàn hệ thống

> ⚠️ Collection này **nằm ở root** Firestore, KHÔNG nằm trong project.
> Hệ thống sẽ tự seed 6 lý do mặc định nếu collection rỗng.

```json
{
  "id": "exreason_001",
  "code": 1,
  "name": "Không liên quan đến câu hỏi nghiên cứu",
  "isActive": true,
  "createdAt": "2026-01-01T00:00:00.000Z"
}
```

**6 lý do mặc định của hệ thống:**
| Code | Tên |
|---|---|
| 1 | Không liên quan đến câu hỏi nghiên cứu |
| 2 | Bài báo không phải tiếng Anh |
| 3 | Bài báo trùng lặp |
| 4 | Bài ngắn, tóm tắt mở rộng hoặc bài xã luận |
| 5 | Không có toàn văn (Full text unavailable) |
| 6 | Ngoài phạm vi thời gian nghiên cứu |

---

## 4. Quy tắc kinh doanh (Business Rules) cần tuân thủ khi Seed

> Đây là các điều kiện hệ thống sẽ kiểm tra. Nếu seed sai các quy tắc này, một số chức năng sẽ không hoạt động đúng.

### ✅ Quy tắc 1: Mảng `memberUserIds` phải đồng bộ
- `projects.memberUserIds` phải chứa UID của **tất cả** thành viên đã có document trong `projects/{projectId}/members/`.
- Owner phải có trong cả 2 chỗ: `members/{ownerId}` (với `role: "OWNER"`) và `memberUserIds`.

### ✅ Quy tắc 2: Double-blind — Bài có 2 quyết định mới tính consensus
- Mỗi bài báo ở trạng thái `SCREENING_TITLE_ABSTRACT` hoặc `SCREENING_FULL_TEXT` cần có **đúng 2** document trong `screeningDecisions` để hệ thống tự tính đồng thuận.
- Nếu 2 quyết định giống nhau (cùng INCLUDE hoặc cùng EXCLUDE) → paper `status` phải phản ánh đúng kết quả đó.
- Nếu khác nhau → `isConflict: true`.

### ✅ Quy tắc 3: Bài EXCLUDED phải có `exclusionReasonId`
- Mọi `screeningDecision` có `decision: "EXCLUDE"` đều **phải** có `exclusionReasonId` hợp lệ trỏ đến một document trong `exclusionReasonLibraries`.
- Bài ở trạng thái `EXCLUDED` nên có ít nhất 1 decision với lý do.

### ✅ Quy tắc 4: `reviewProcessPapers` bắt buộc cho các bài vào quy trình
- Bài báo muốn hiển thị trong màn hình sàng lọc / trích xuất **bắt buộc** phải có entry trong `reviewProcessPapers`.
- Các bài `DUPLICATE` không nên được thêm vào `reviewProcessPapers`.

### ✅ Quy tắc 5: `status` của bài báo phải nhất quán với số quyết định
- Bài `IMPORTED`: Chưa có `screeningDecision` nào.
- Bài `SCREENING_TITLE_ABSTRACT`: Có thể có 1 decision hoặc 2 decision nhưng đang còn conflict.
- Bài `SCREENING_FULL_TEXT`: Đã có 2 decision ở vòng `TITLE_ABSTRACT` đồng thuận INCLUDE.
- Bài `INCLUDED`: Đã có 2 decision ở vòng `FULL_TEXT` đồng thuận INCLUDE.
- Bài `EXCLUDED`: Có decision với kết quả EXCLUDE (đã qua conflict resolution nếu cần).

### ✅ Quy tắc 6: Số liệu `prismaReports.statistics` phải đúng với thực tế
- Các con số trong `statistics` phải khớp với số lượng paper thực tế trong Firestore.
- `recordsIdentified` = Tổng số paper trong `projects/{projectId}/papers/`.
- `duplicatesRemoved` = Số paper có `isDuplicate: true`.
- `studiesIncluded` = Số paper có `status: "INCLUDED"`.

---

## 5. Ví dụ Dữ liệu Hoàn chỉnh — Dự án mẫu đã hoàn thành

Dưới đây là template dữ liệu tối thiểu để seed 1 dự án đã nghiên cứu xong với:
- 1 Leader, 2 Reviewers
- 5 bài báo (3 Included, 1 Excluded, 1 Duplicate)
- Đủ quyết định sàng lọc, tổng hợp và snapshot PRISMA

### Bước 1 — Seed Users
```json
[
  { "uid": "leader_001", "email": "leader@slr.edu.vn", "displayName": "GS. Nguyễn Văn Leader", "globalRole": "USER" },
  { "uid": "reviewer_001", "email": "reviewer1@slr.edu.vn", "displayName": "ThS. Trần Thị Reviewer 1", "globalRole": "USER" },
  { "uid": "reviewer_002", "email": "reviewer2@slr.edu.vn", "displayName": "ThS. Lê Văn Reviewer 2", "globalRole": "USER" }
]
```

### Bước 2 — Seed Project
```json
{
  "id": "proj_ai_edu_2026",
  "name": "AI trong Giáo dục Đại học: Tổng quan Hệ thống 2020-2026",
  "description": "Tổng hợp bằng chứng về tác động của AI lên kết quả học tập sinh viên",
  "domain": "Education Technology / Artificial Intelligence",
  "status": "COMPLETED",
  "ownerId": "leader_001",
  "memberUserIds": ["leader_001", "reviewer_001", "reviewer_002"],
  "startDate": "2026-01-10T00:00:00.000Z",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-06-30T00:00:00.000Z"
}
```

### Bước 3 — Seed Members
```json
[
  { "userId": "leader_001", "role": "OWNER", "email": "leader@slr.edu.vn", "fullName": "GS. Nguyễn Văn Leader", "joinedAt": "2026-01-01T00:00:00.000Z" },
  { "userId": "reviewer_001", "role": "REVIEWER", "email": "reviewer1@slr.edu.vn", "fullName": "ThS. Trần Thị Reviewer 1", "joinedAt": "2026-01-05T00:00:00.000Z" },
  { "userId": "reviewer_002", "role": "REVIEWER", "email": "reviewer2@slr.edu.vn", "fullName": "ThS. Lê Văn Reviewer 2", "joinedAt": "2026-01-05T00:00:00.000Z" }
]
```

### Bước 4 — Seed Papers (5 bài)
```json
[
  {
    "id": "paper_001",
    "title": "Adaptive Learning Systems in Higher Education: A Meta-Analysis",
    "status": "INCLUDED",
    "isDuplicate": false,
    "year": 2024,
    "source": "SEMANTIC_SCHOLAR"
  },
  {
    "id": "paper_002",
    "title": "ChatGPT as a Learning Assistant: Student Perceptions",
    "status": "INCLUDED",
    "isDuplicate": false,
    "year": 2023,
    "source": "CROSSREF"
  },
  {
    "id": "paper_003",
    "title": "LLM-based Intelligent Tutoring Systems: A Systematic Review",
    "status": "INCLUDED",
    "isDuplicate": false,
    "year": 2024,
    "source": "SEMANTIC_SCHOLAR"
  },
  {
    "id": "paper_004",
    "title": "AI Tools in Education: Short Position Paper",
    "status": "EXCLUDED",
    "isDuplicate": false,
    "year": 2023,
    "source": "MANUAL"
  },
  {
    "id": "paper_005",
    "title": "Adaptive Learning Systems in Universities: A Meta-Analysis",
    "status": "DUPLICATE",
    "isDuplicate": true,
    "duplicateOfPaperId": "paper_001",
    "year": 2024,
    "source": "FILE_UPLOAD"
  }
]
```

---

## 6. Cách chạy Seed Script có sẵn trong hệ thống

```bash
# Seed dữ liệu mẫu mặc định (2 projects mẫu)
npm run seed

# Seed test reviewers vào 1 project cụ thể
npx tsx src/scripts/seed-test-reviewers.ts <projectId>
```

**Biến môi trường cần thiết trước khi chạy seed:**
```env
SEED_ADMIN_PASSWORD=your_admin_password
SEED_REVIEWER_PASSWORD=your_reviewer_password
```

---

## 7. Checklist kiểm tra sau khi Seed

Sau khi seed xong, kiểm tra nhanh bằng cách gọi các API sau:

| Kiểm tra | API call |
|---|---|
| Dự án tồn tại | `GET /api/projects/{projectId}` |
| Danh sách thành viên | `GET /api/projects/{projectId}/members` |
| Protocol đã có | `GET /api/projects/{projectId}/protocol` |
| Bài báo đã import | `GET /api/projects/{projectId}/papers` |
| Tính toán PRISMA đúng | `GET /api/projects/{projectId}/prisma` |
| Synthesis themes | `GET /api/projects/{projectId}/synthesis/themes` |

> ✅ Nếu tất cả API trả về dữ liệu đúng, dự án đã được seed thành công và tương thích với đầy đủ chức năng của hệ thống SRSS.
