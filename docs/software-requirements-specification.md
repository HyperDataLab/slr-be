---
title: Software Requirements Specification (SRS)
system: Systematic Review Support System (SRSS)
version: 1.3.0
status: Draft - Role workflows documented
date: 2026-09-29
scope: slr-be and slr-fe
---

# Software Requirements Specification (SRS)

## 1. Tổng quan tài liệu

### 1.1 Mục đích

Tài liệu này đặc tả các yêu cầu của **Systematic Review Support System (SRSS)** — hệ thống web hỗ trợ nhóm nghiên cứu thực hiện Systematic Literature Review (SLR) theo quy trình PRISMA 2020.

SRS là tài liệu tham chiếu chung cho:

- Chủ dự án, quản trị viên và nhóm reviewer.
- Nhóm phân tích nghiệp vụ, thiết kế và phát triển.
- Nhóm kiểm thử, nghiệm thu và vận hành.
- Các bên tích hợp API, AI, GROBID và nguồn dữ liệu học thuật.

### 1.2 Phạm vi sản phẩm

SRSS số hóa vòng đời một bài tổng quan tài liệu có hệ thống:

```text
Lập protocol
  → Tìm kiếm/nhập tài liệu
  → Loại trùng
  → Sàng lọc title/abstract
  → Sàng lọc full-text
  → Đánh giá chất lượng
  → Trích xuất dữ liệu
  → Tổng hợp bằng chứng
  → Báo cáo PRISMA
```

Phạm vi kỹ thuật gồm:

- `slr-fe`: ứng dụng web React, TypeScript và Vite.
- `slr-be`: REST API Node.js, TypeScript, Express và Firebase Admin.
- Firebase Authentication, Cloud Firestore và Firebase Storage.
- Tích hợp nguồn tìm kiếm học thuật, GROBID và dịch vụ AI.

### 1.3 Ngoài phạm vi

Các nội dung sau không thuộc phạm vi bắt buộc của phiên bản SRS này:

- Xuất bản bài báo hoặc gửi bài trực tiếp tới tạp chí.
- Thay thế quyết định chuyên môn của reviewer bằng AI.
- Xây dựng kho dữ liệu toàn văn học thuật có bản quyền.
- Quản lý thanh toán, ngân sách hoặc quy trình phê duyệt của trường/tổ chức.

### 1.4 Quy ước yêu cầu

- **MUST**: yêu cầu bắt buộc để nghiệm thu.
- **SHOULD**: yêu cầu ưu tiên cao nhưng có thể lập kế hoạch sau nếu được phê duyệt.
- **MAY**: chức năng tùy chọn.
- Mỗi yêu cầu có mã duy nhất để dùng trong backlog, test case và biên bản nghiệm thu.

### 1.5 Thuật ngữ

| Thuật ngữ | Ý nghĩa |
|---|---|
| SLR | Systematic Literature Review — tổng quan tài liệu có hệ thống |
| PRISMA | Preferred Reporting Items for Systematic Reviews and Meta-Analyses |
| Protocol | Đề cương nghiên cứu của một review |
| Paper/Study | Một bản ghi bài báo/nghiên cứu trong project |
| Screening | Sàng lọc bài báo theo tiêu chí nghiên cứu |
| Reviewer | Thành viên thực hiện đánh giá/sàng lọc/trích xuất |
| Full text | Nội dung toàn văn, thường ở dạng PDF |
| PICO/PICOC | Population, Intervention, Comparison, Outcome, Context |
| RBAC | Role-Based Access Control |
| GROBID | Dịch vụ phân tích cấu trúc và metadata của PDF học thuật |

### 1.6 Tài liệu tham chiếu

- [Domain Model](DOMAIN_MODEL.md)
- [API Design](API_DESIGN.md)
- [Firestore Data Model](FIRESTORE_DATA_MODEL.md)
- [Security Model](SECURITY_MODEL.md)
- [System Documentation](SYSTEM_DOCUMENTATION.md)
- Frontend API and integration documents under `slr-fe/docs/`

## 2. Mô tả sản phẩm

### 2.1 Vấn đề cần giải quyết

Quy trình SLR truyền thống thường phân tán trên spreadsheet, email, thư mục PDF và công cụ tìm kiếm độc lập. Điều này gây khó khăn trong việc:

- Theo dõi trạng thái và lịch sử của từng bài báo.
- Phân công reviewer và xử lý bất đồng.
- Đảm bảo tính nhất quán của tiêu chí chọn/loại.
- Tái lập số liệu PRISMA.
- Bảo vệ dữ liệu nghiên cứu và giới hạn truy cập theo project.

### 2.2 Mục tiêu sản phẩm

1. Cung cấp một workspace tập trung cho toàn bộ quy trình SLR.
2. Hỗ trợ cộng tác nhiều reviewer trong cùng project.
3. Lưu lại quyết định, dữ liệu trích xuất và audit history có cấu trúc.
4. Tự động hóa các thao tác lặp lại như nhập liệu, loại trùng, phân tích PDF và tính PRISMA.
5. Cung cấp API và mô hình dữ liệu đủ rõ để frontend, backend và dịch vụ ngoài tích hợp nhất quán.

### 2.3 Bối cảnh hệ thống

```text
┌─────────────────────┐       HTTPS/JSON        ┌─────────────────────┐
│  React/Vite Web App │ ───────────────────────▶│ Express REST API    │
│  slr-fe             │◀─────────────────────── │ slr-be              │
└─────────┬───────────┘    access/refresh token  └─────────┬───────────┘
          │                                                │
          │ Firebase Auth                                  │ Firebase Admin
          ▼                                                ▼
   ┌──────────────┐                              ┌─────────────────────┐
   │ User session │                              │ Firestore / Storage │
   └──────────────┘                              └─────────┬───────────┘
                                                           │
                              ┌────────────────────────────┼───────────────────────────┐
                              ▼                            ▼                           ▼
                       Semantic Scholar                GROBID                    AI provider
```

### 2.4 Giả định và phụ thuộc

- Người dùng có tài khoản hợp lệ hoặc được quản trị viên mời vào project.
- Firebase project, credentials và các biến môi trường được cấu hình đúng.
- Dịch vụ ngoài có thể bị giới hạn tốc độ, lỗi mạng hoặc không khả dụng tạm thời.
- PDF được người dùng cung cấp phải tuân thủ quyền sử dụng và chính sách bản quyền.
- Firebase/Firestore là nguồn dữ liệu chính của backend hiện tại; các module lưu trữ khác phải được xác định rõ trước khi phát hành production.

## 3. Người dùng và quyền hạn

### 3.1 Actor

| Actor | Mô tả |
|---|---|
| Guest | Người chưa đăng nhập; chỉ được truy cập trang công khai và màn hình đăng nhập |
| System Administrator | Quản trị toàn hệ thống, người dùng, template và audit log |
| Project Owner | Người tạo project, có toàn quyền trong project |
| Project Administrator | Quản lý cấu hình project, thành viên, template và conflict |
| Reviewer | Thực hiện screening, quality assessment, data extraction và synthesis |
| Viewer | Chỉ xem dữ liệu project được cấp quyền |
| External Provider | Dịch vụ Semantic Scholar, GROBID hoặc AI được gọi qua backend |

### 3.2 Mô hình quyền

Backend hiện định nghĩa project role theo thứ bậc:

```text
OWNER > ADMIN > REVIEWER > VIEWER
```

Yêu cầu nghiệm thu phải kiểm tra quyền ở backend; frontend chỉ được dùng để cải thiện trải nghiệm và điều hướng.

## 4. Yêu cầu chức năng

### 4.1 Identity and Access Management

| ID | Priority | Requirement |
|---|---|---|
| FR-AUTH-001 | MUST | Hệ thống phải cho phép người dùng đăng ký, đăng nhập và đăng xuất. |
| FR-AUTH-002 | MUST | Hệ thống phải hỗ trợ xác thực bằng Firebase Authentication và/hoặc OAuth provider được cấu hình. |
| FR-AUTH-003 | MUST | Backend phải xác thực access token từ header `Authorization: Bearer <token>` trước khi truy cập tài nguyên bảo vệ. |
| FR-AUTH-004 | MUST | Hệ thống phải refresh access token khi token hết hạn nhưng refresh session còn hợp lệ. |
| FR-AUTH-005 | MUST | Hệ thống phải đồng bộ user profile vào collection `users` sau lần đăng nhập hoặc đăng ký thành công. |
| FR-AUTH-006 | MUST | Người dùng không xác thực phải bị chuyển tới màn hình đăng nhập khi truy cập route bảo vệ. |
| FR-AUTH-007 | MUST | System Administrator phải quản lý trạng thái và thông tin cơ bản của user theo chính sách tổ chức. |
| FR-AUTH-008 | MUST | Hệ thống phải không tiết lộ secret, Firebase credential hoặc token trong log và response. |

### 4.2 Quản lý project và thành viên

| ID | Priority | Requirement |
|---|---|---|
| FR-PROJ-001 | MUST | Owner/Administrator phải tạo project với tên, mô tả và domain nghiên cứu. |
| FR-PROJ-002 | MUST | Thành viên được phép xem danh sách project mà họ tham gia. |
| FR-PROJ-003 | MUST | Owner/Administrator phải cập nhật metadata và trạng thái project. |
| FR-PROJ-004 | MUST | Chỉ Owner được xóa project hoặc thao tác tương đương có tính hủy dữ liệu. |
| FR-PROJ-005 | MUST | Owner/Administrator phải mời, thêm, đổi role và loại thành viên khỏi project. |
| FR-PROJ-006 | MUST | Hệ thống phải kiểm tra quyền project trên từng request có `projectId`. |
| FR-PROJ-007 | SHOULD | Hệ thống nên hỗ trợ lời mời có trạng thái pending, accepted, rejected và cancelled. |
| FR-PROJ-008 | MUST | Hệ thống phải theo dõi trạng thái vòng đời project: Planning, Identification, Screening, Extraction, Synthesis và Completed. |

### 4.3 Protocol và planning

| ID | Priority | Requirement |
|---|---|---|
| FR-PROT-001 | MUST | Owner/Administrator phải tạo và cập nhật research questions. |
| FR-PROT-002 | MUST | Hệ thống phải lưu cấu trúc PICO/PICOC gồm Population, Intervention, Comparison, Outcome và Context. |
| FR-PROT-003 | MUST | Owner/Administrator phải định nghĩa inclusion criteria và exclusion criteria. |
| FR-PROT-004 | MUST | Protocol phải gắn với đúng project và được bảo vệ bởi project role. |
| FR-PROT-005 | SHOULD | Hệ thống nên lưu thời điểm cập nhật và người cập nhật protocol. |
| FR-PROT-006 | SHOULD | Hệ thống nên cảnh báo khi thay đổi protocol có thể ảnh hưởng đến các bước screening đã bắt đầu. |

### 4.4 Search và identification

| ID | Priority | Requirement |
|---|---|---|
| FR-ID-001 | MUST | Reviewer trở lên phải tạo search source và search strategy cho project. |
| FR-ID-002 | MUST | Hệ thống phải lưu query, source, thời điểm chạy, người chạy và kết quả của một search execution. |
| FR-ID-003 | SHOULD | Hệ thống nên hỗ trợ tìm kiếm Semantic Scholar hoặc nguồn học thuật tương thích. |
| FR-ID-004 | MUST | Hệ thống phải hỗ trợ nhập paper thủ công và nhập theo lô từ RIS, BibTeX, CSV, DOI hoặc nguồn được cấu hình. |
| FR-ID-005 | MUST | Mỗi lần nhập phải tạo import batch chứa source, người tạo, thời gian, số lượng và trạng thái xử lý. |
| FR-ID-006 | MUST | Hệ thống phải hiển thị danh sách paper đã nhập với search, filter, sort và pagination. |
| FR-ID-007 | SHOULD | Người dùng nên có thể lưu, cập nhật, xóa và tái sử dụng filter collection của paper pool. |
| FR-ID-008 | MUST | Hệ thống phải phân biệt paper mới, paper đã thuộc process và paper bị loại do duplicate khi thêm vào process. |

### 4.5 Paper repository và full-text

| ID | Priority | Requirement |
|---|---|---|
| FR-PAPER-001 | MUST | Hệ thống phải lưu metadata tối thiểu của paper: title, authors, abstract, DOI, year, journal và nguồn. |
| FR-PAPER-002 | MUST | Hệ thống phải gán ID ổn định cho paper và cho phép truy xuất chi tiết bằng ID. |
| FR-PAPER-003 | MUST | Reviewer phải upload PDF full-text theo project/paper. |
| FR-PAPER-004 | MUST | Hệ thống phải lưu trạng thái full-text: chưa có, đang xử lý, đã xử lý hoặc lỗi. |
| FR-PAPER-005 | MUST | Hệ thống phải kiểm soát loại file, kích thước file và quyền truy cập trước khi lưu PDF. |
| FR-PAPER-006 | SHOULD | Hệ thống nên cho phép xem PDF, tìm kiếm text và hiển thị metadata trong cùng workspace. |
| FR-PAPER-007 | MUST | Xóa paper phải kiểm tra quyền và xử lý các sub-resource liên quan theo chính sách dữ liệu. |

### 4.6 Deduplication

| ID | Priority | Requirement |
|---|---|---|
| FR-DEDUP-001 | MUST | Hệ thống phải phát hiện candidate duplicates dựa trên DOI, title, authors và/hoặc metadata tương đồng. |
| FR-DEDUP-002 | MUST | Reviewer/Administrator phải xem hai bản ghi cạnh nhau trước khi xác nhận duplicate. |
| FR-DEDUP-003 | MUST | Hệ thống phải ghi nhận quyết định duplicate, người quyết định, thời gian và lý do. |
| FR-DEDUP-004 | MUST | Paper được xác nhận duplicate phải không được đếm như một study độc lập trong các bước tiếp theo. |
| FR-DEDUP-005 | SHOULD | Hệ thống nên hỗ trợ chọn bản ghi chính và hợp nhất metadata khi resolve duplicate. |

### 4.7 Screening và study selection

| ID | Priority | Requirement |
|---|---|---|
| FR-SCR-001 | MUST | Hệ thống phải hỗ trợ ít nhất hai giai đoạn: title/abstract screening và full-text screening. |
| FR-SCR-002 | MUST | Administrator/Lead Reviewer phải tạo process, cấu hình trạng thái và phân công reviewer. |
| FR-SCR-003 | MUST | Reviewer phải gửi quyết định Include, Exclude hoặc Uncertain theo từng paper và stage. |
| FR-SCR-004 | MUST | Quyết định Exclude phải có exclusion reason khi stage yêu cầu. |
| FR-SCR-005 | MUST | Hệ thống phải phát hiện conflict khi quyết định của các reviewer không thống nhất. |
| FR-SCR-006 | MUST | Lead Reviewer/Administrator phải xem và resolve conflict, kèm final decision và ghi chú. |
| FR-SCR-007 | MUST | Hệ thống phải hiển thị trạng thái paper theo quyết định hiện tại: pending, included, excluded, conflicted hoặc resolved. |
| FR-SCR-008 | MUST | Hệ thống phải ngăn reviewer chưa được phân công gửi quyết định cho process. |
| FR-SCR-009 | SHOULD | Hệ thống nên hỗ trợ keyboard navigation, bulk assignment và queue theo workload. |
| FR-SCR-010 | MUST | Hệ thống phải làm rõ chính sách thay đổi quyết định sau khi submit; nếu quyết định immutable thì UI không được hiển thị thao tác gây hiểu nhầm. |

### 4.8 Quality assessment

| ID | Priority | Requirement |
|---|---|---|
| FR-QA-001 | MUST | Administrator phải tạo quality assessment template gồm các criterion, mô tả, thang điểm và trọng số nếu có. |
| FR-QA-002 | MUST | Hệ thống phải phân công paper và reviewer cho quality assessment process. |
| FR-QA-003 | MUST | Reviewer phải nhập score và comment cho từng criterion. |
| FR-QA-004 | MUST | Hệ thống phải tính và lưu total/overall score theo template. |
| FR-QA-005 | MUST | Hệ thống phải hiển thị tiến độ reviewer, paper chưa đánh giá và paper có conflict. |
| FR-QA-006 | SHOULD | Lead Reviewer nên có thể resolve chênh lệch giữa các assessment. |
| FR-QA-007 | MUST | Dữ liệu quality assessment phải gắn với project, paper, reviewer và template version. |

### 4.9 Data extraction

| ID | Priority | Requirement |
|---|---|---|
| FR-EXT-001 | MUST | Administrator phải tạo extraction template với field type, label, mô tả, bắt buộc/tùy chọn và thứ tự. |
| FR-EXT-002 | MUST | Hệ thống phải hỗ trợ field text, number, single choice, multiple choice và kiểu dữ liệu phù hợp với template. |
| FR-EXT-003 | MUST | Reviewer phải nhập, lưu nháp và submit extraction record cho paper được phân công. |
| FR-EXT-004 | MUST | Hệ thống phải hỗ trợ reviewer workspace có PDF/context panel khi trích xuất. |
| FR-EXT-005 | SHOULD | Hệ thống nên lưu evidence coordinate hoặc reference tới vị trí bằng chứng trong PDF. |
| FR-EXT-006 | MUST | Hệ thống phải ghi audit history cho thay đổi trường dữ liệu quan trọng. |
| FR-EXT-007 | SHOULD | Lead Reviewer nên có thể xem, so sánh và chốt consensus giữa nhiều extraction record. |
| FR-EXT-008 | MUST | Hệ thống phải cho phép xuất dữ liệu extraction theo định dạng có cấu trúc như CSV hoặc JSON. |

### 4.10 Synthesis

| ID | Priority | Requirement |
|---|---|---|
| FR-SYN-001 | MUST | Reviewer phải tạo theme gắn với research question hoặc mục tiêu nghiên cứu. |
| FR-SYN-002 | MUST | Reviewer phải liên kết paper/evidence vào theme. |
| FR-SYN-003 | MUST | Hệ thống phải lưu mô tả, nguồn bằng chứng, người tạo và thời gian cập nhật của theme/evidence. |
| FR-SYN-004 | SHOULD | Hệ thống nên hỗ trợ soạn thảo synthesis document và preview trước khi xuất. |
| FR-SYN-005 | SHOULD | Hệ thống nên cung cấp AI assistance dưới dạng gợi ý, không tự động thay thế nội dung đã xác nhận. |

### 4.11 PRISMA và reporting

| ID | Priority | Requirement |
|---|---|---|
| FR-PRISMA-001 | MUST | Hệ thống phải tính các số liệu PRISMA từ dữ liệu paper/import/screening hiện tại. |
| FR-PRISMA-002 | MUST | Hệ thống phải phân biệt số bản ghi được tìm thấy, loại duplicate, screened, excluded, included và lý do loại. |
| FR-PRISMA-003 | MUST | Người có quyền xem project phải xem được PRISMA flow summary. |
| FR-PRISMA-004 | MUST | Administrator/Owner phải tạo historical PRISMA snapshot. |
| FR-PRISMA-005 | MUST | Snapshot phải lưu thời điểm, người tạo và các số liệu tại thời điểm tạo; không bị thay đổi khi dữ liệu live thay đổi. |
| FR-PRISMA-006 | SHOULD | Hệ thống nên hỗ trợ xuất PRISMA diagram/report dạng PDF hoặc ảnh. |

### 4.12 AI, PDF processing và external services

| ID | Priority | Requirement |
|---|---|---|
| FR-AI-001 | MUST | Backend phải tách external provider call khỏi request xử lý chính khi tác vụ có thể chạy lâu. |
| FR-AI-002 | MUST | Hệ thống phải hiển thị trạng thái job: pending, processing, completed hoặc failed. |
| FR-AI-003 | MUST | GROBID phải được dùng để phân tích PDF khi provider được cấu hình và khả dụng. |
| FR-AI-004 | SHOULD | AI có thể cung cấp gợi ý screening, metadata hoặc extraction dựa trên dữ liệu paper. |
| FR-AI-005 | MUST | Mọi kết quả AI phải được đánh dấu là suggestion và phải cho phép reviewer kiểm tra trước khi ghi nhận quyết định chính thức. |
| FR-AI-006 | MUST | Hệ thống phải xử lý timeout, rate limit, lỗi provider và cho phép retry có kiểm soát. |
| FR-AI-007 | MUST | Không gửi dữ liệu không cần thiết hoặc credential nội bộ tới external provider. |

### 4.13 Notification, audit và collaboration

| ID | Priority | Requirement |
|---|---|---|
| FR-COLLAB-001 | SHOULD | Hệ thống nên tạo notification khi được mời project, được phân công, có conflict hoặc job hoàn tất. |
| FR-COLLAB-002 | MUST | Người dùng phải xem danh sách notification và đánh dấu đã đọc. |
| FR-COLLAB-003 | MUST | Hệ thống phải ghi audit log cho các hành động quản trị, thay đổi quyền, quyết định screening và thay đổi dữ liệu quan trọng. |
| FR-COLLAB-004 | SHOULD | Hệ thống nên hỗ trợ cập nhật realtime hoặc refresh có kiểm soát cho trạng thái collaboration. |

## 5. Giao diện bên ngoài

### 5.1 Giao diện người dùng

Frontend phải cung cấp các khu vực chính sau:

- Authentication: đăng nhập, đăng ký, policy và session state.
- Home/project list: danh sách và tạo project.
- Project detail: protocol, thành viên, mục tiêu và cấu hình.
- Paper repository: import, filter, pagination, paper details và full-text.
- Review process workspace: identification, screening, QA, extraction, synthesis.
- PRISMA report: live summary, history và export.
- Admin: user, master source, template, setting và audit log.

UI phải hiển thị loading, empty, error, forbidden và completed state cho các request bất đồng bộ.

### 5.2 REST API

- Base path hiện tại: `/api`.
- Response thành công chuẩn:

```json
{
  "success": true,
  "data": {}
}
```

- Response lỗi chuẩn:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description"
  }
}
```

Các nhóm endpoint chính:

| Nhóm | Prefix |
|---|---|
| Health | `/api/health` |
| Auth/users | `/api/auth`, `/api/users` |
| Projects | `/api/projects` |
| Protocol | `/api/projects/:projectId/protocol` |
| Papers | `/api/projects/:projectId/papers` |
| Deduplication | `/api/projects/:projectId/deduplication` |
| Screening | `/api/projects/:projectId/screening` |
| Quality | `/api/projects/:projectId/quality` |
| Extraction | `/api/projects/:projectId/extraction` |
| Synthesis | `/api/projects/:projectId/synthesis` |
| PRISMA | `/api/projects/:projectId/prisma` |
| AI | `/api/projects/:projectId/ai` |
| Search | `/api/projects/:projectId/search` |

### 5.3 Authentication interface

- Frontend phải gửi access token trong `Authorization` header.
- Backend phải reject token thiếu, sai hoặc hết hạn bằng lỗi xác thực phù hợp.
- Refresh flow phải không tạo vòng lặp vô hạn khi endpoint refresh thất bại.
- Session phải được xóa ở frontend khi refresh thất bại hoặc user logout.

### 5.4 File và storage interface

- PDF là định dạng file chính cho full-text.
- File phải được lưu vào Firebase Storage hoặc storage provider được phê duyệt.
- Metadata file phải lưu cùng paper/job để có thể truy xuất và kiểm tra trạng thái.
- File phải được bảo vệ theo project membership.

### 5.5 External provider interface

Mỗi provider phải có adapter/service riêng, timeout, retry policy và error mapping. Provider không được gọi trực tiếp từ UI.

## 6. Yêu cầu dữ liệu

### 6.1 Thực thể chính

| Entity | Nội dung chính |
|---|---|
| User | Firebase UID, email, display name, global role, timestamps |
| Project | Tên, mô tả, domain, owner, status, timestamps |
| ProjectMember | User, project role, joinedAt |
| Protocol | Research questions, PICOC, inclusion/exclusion criteria |
| SearchSource | Tên, loại nguồn, cấu hình |
| SearchExecution | Query, source, thời gian, trạng thái và kết quả |
| ImportBatch | Nguồn, số lượng, trạng thái, người tạo |
| Paper | Metadata, status, DOI, full-text state và timestamps |
| ScreeningDecision | Reviewer, stage, decision, reason, comment |
| QualityTemplate | Criteria, score range, weight và version |
| QualityAssessment | Reviewer scores, comments, total score |
| ExtractionTemplate | Fields, types, validation và version |
| ExtractionRecord | Reviewer data, status, evidence và timestamps |
| Theme/Evidence | Synthesis theme và liên kết tới paper/data |
| PrismaReport | Snapshot counts, generatedBy và generatedAt |
| AuditLog | Actor, action, entity, details và timestamp |
| Notification | Recipient, type, payload, read state và timestamp |

### 6.2 Firestore path chuẩn

```text
/users/{userId}
/projects/{projectId}
/projects/{projectId}/members/{userId}
/projects/{projectId}/protocol/main
/projects/{projectId}/searchSources/{sourceId}
/projects/{projectId}/importBatches/{batchId}
/projects/{projectId}/papers/{paperId}
/projects/{projectId}/papers/{paperId}/screeningDecisions/{decisionId}
/projects/{projectId}/papers/{paperId}/qualityAssessments/{assessmentId}
/projects/{projectId}/papers/{paperId}/extractionRecords/{recordId}
/projects/{projectId}/prismaReports/{reportId}
/projects/{projectId}/auditLogs/{auditId}
```

### 6.3 Vòng đời paper

```text
IMPORTED
   ├── DUPLICATE
   └── SCREENING_TITLE_ABSTRACT
           ├── EXCLUDED
           └── SCREENING_FULL_TEXT
                   ├── EXCLUDED
                   └── INCLUDED
                           ├── QUALITY_ASSESSMENT
                           ├── DATA_EXTRACTION
                           └── SYNTHESIS
```

Trạng thái phải được cập nhật theo event/decision hợp lệ; không được tự ý chuyển trạng thái bằng cách bỏ qua điều kiện workflow.

### 6.4 Toàn vẹn và lưu vết dữ liệu

- Mọi record phải có ID ổn định và timestamps.
- Các thao tác thay đổi quyền, quyết định, conflict và dữ liệu extraction quan trọng phải có audit trail.
- Snapshot PRISMA phải bất biến sau khi tạo.
- Xóa dữ liệu liên quan phải tuân thủ retention policy và được giới hạn cho Owner/Administrator.

## 7. Yêu cầu phi chức năng

### 7.1 Bảo mật

| ID | Requirement |
|---|---|
| NFR-SEC-001 | Mọi API bảo vệ phải kiểm tra Firebase ID token ở backend. |
| NFR-SEC-002 | Mọi API có `projectId` phải kiểm tra membership và role tại backend. |
| NFR-SEC-003 | CORS chỉ cho phép frontend origin được cấu hình. |
| NFR-SEC-004 | Secret và credential chỉ được lấy từ environment/secret manager, không hard-code. |
| NFR-SEC-005 | PDF và dữ liệu project chỉ được đọc bởi người có quyền. |
| NFR-SEC-006 | Log không được chứa access token, refresh token hoặc nội dung nhạy cảm không cần thiết. |
| NFR-SEC-007 | Dev authentication fallback chỉ được bật trong môi trường development/test được kiểm soát. |

### 7.2 Hiệu năng

| ID | Requirement |
|---|---|
| NFR-PERF-001 | Các danh sách paper, member, notification và audit log phải hỗ trợ pagination khi dữ liệu lớn. |
| NFR-PERF-002 | Các tác vụ parse PDF, AI và import lớn phải chạy bất đồng bộ hoặc có cơ chế job status. |
| NFR-PERF-003 | Frontend phải tránh gửi lại request không cần thiết bằng cache/invalidation có kiểm soát. |
| NFR-PERF-004 | Paper pool phải hỗ trợ server-side filter/search khi quy mô dữ liệu vượt ngưỡng client-side an toàn. |

### 7.3 Độ tin cậy và khả năng phục hồi

| ID | Requirement |
|---|---|
| NFR-REL-001 | Lỗi provider hoặc network phải trả về error code ổn định, không làm lộ stack production. |
| NFR-REL-002 | Import và processing job phải có trạng thái lỗi và khả năng retry an toàn. |
| NFR-REL-003 | Batch write phải được dùng cho các thay đổi Firestore cần tính nhất quán. |
| NFR-REL-004 | Shutdown backend phải đóng server graceful và không làm mất request đã hoàn tất. |

### 7.4 Khả năng sử dụng và accessibility

| ID | Requirement |
|---|---|
| NFR-UX-001 | Người dùng phải luôn biết project, process, stage và paper hiện tại. |
| NFR-UX-002 | UI phải có feedback cho loading, success, validation error, network error và forbidden state. |
| NFR-UX-003 | Các thao tác có hậu quả dữ liệu như submit decision, resolve duplicate và delete phải có confirmation phù hợp. |
| NFR-UX-004 | Form và control chính phải sử dụng label, keyboard focus và thông báo lỗi có thể đọc được. |
| NFR-UX-005 | UI phải hoạt động trên desktop và kích thước màn hình phổ biến của nhóm nghiên cứu. |

### 7.5 Khả năng bảo trì và quan sát

| ID | Requirement |
|---|---|
| NFR-MNT-001 | Backend phải duy trì phân lớp route/controller/service và validation schema rõ ràng. |
| NFR-MNT-002 | Frontend phải tách page, component, hook, service, type và state theo domain. |
| NFR-MNT-003 | API contract phải được cập nhật đồng thời khi thay đổi request/response. |
| NFR-MNT-004 | Hệ thống phải có structured logging cho lỗi request, provider job và authorization failure. |
| NFR-MNT-005 | Mỗi module quan trọng phải có unit/integration test cho happy path và permission failure. |

## 8. Quy tắc nghiệp vụ

1. Người không thuộc project không được đọc hoặc thay đổi dữ liệu project.
2. Owner có quyền cao nhất trong project; Administrator không mặc nhiên được xóa Owner hoặc xóa project nếu chưa được cấp policy tương ứng.
3. Reviewer chỉ được thao tác trên process/paper được phân công hoặc quyền được mở rộng rõ ràng.
4. Paper duplicate không được tính là study độc lập trong PRISMA.
5. Conflict phải được hiển thị riêng và chỉ người có quyền mới được resolve.
6. Inclusion/exclusion reason phải nhất quán giữa UI, API và report.
7. AI suggestion không phải là quyết định cuối cùng nếu chưa có reviewer xác nhận.
8. PRISMA live calculation phải truy xuất từ dữ liệu workflow hiện tại; snapshot phải độc lập với dữ liệu live sau thời điểm tạo.
9. Mọi thay đổi role và quyết định workflow có ảnh hưởng đến audit phải được lưu actor và timestamp.
10. Không cho phép client tự quyết định quyền; mọi quyền quan trọng phải được enforce ở backend.

## 9. Tiêu chí nghiệm thu cấp sản phẩm

### 9.1 End-to-end workflow

- User đăng nhập và tạo được project.
- Owner cấu hình protocol, PICO/PICOC và criteria.
- Reviewer tạo search strategy hoặc import paper batch.
- Hệ thống phát hiện và xử lý duplicate.
- Reviewer thực hiện title/abstract và full-text screening.
- Conflict được tạo, hiển thị và resolve đúng quyền.
- Paper included có thể đi qua quality assessment và data extraction.
- Reviewer tạo theme/evidence cho synthesis.
- PRISMA live report phản ánh đúng số liệu workflow.
- Snapshot PRISMA sau khi tạo không thay đổi khi dữ liệu live thay đổi.

### 9.2 Permission testing

Phải có test chứng minh:

- Guest bị chặn khỏi API bảo vệ.
- Viewer không tạo/sửa/xóa dữ liệu quản trị.
- Reviewer không đổi project setting nếu không được cấp quyền.
- Administrator có thể quản lý thành viên/template theo policy.
- Owner có thể quản lý toàn bộ project.
- Global Administrator có quyền theo global policy nhưng vẫn phải có audit trail.

### 9.3 Data and failure testing

- Import file sai định dạng được báo lỗi rõ ràng.
- Duplicate retry không tạo bản ghi trùng ngoài ý muốn.
- Token hết hạn được refresh hoặc logout đúng cách.
- Provider timeout không làm mất paper/job đã lưu.
- PDF không được truy cập từ project khác.
- Error response giữ đúng JSON envelope và không lộ stack ở production.

## 10. Traceability matrix

| Mục tiêu | Requirement groups | Nguồn triển khai chính |
|---|---|---|
| Cộng tác an toàn | FR-AUTH, FR-PROJ, FR-COLLAB, NFR-SEC | `slr-be/src/middleware`, `slr-be/src/modules/auth`, `slr-fe/src/redux`, `slr-fe/src/components/auth` |
| Chuẩn hóa protocol | FR-PROT | `slr-be/src/modules/protocol`, `slr-fe/src/components/projects/protocol` |
| Thu thập paper | FR-ID, FR-PAPER | `slr-be/src/modules/search`, `slr-be/src/modules/papers`, `slr-fe/src/services/paperImportService.ts` |
| Giảm duplicate | FR-DEDUP | `slr-be/src/modules/deduplication`, `slr-fe/src/services/deduplicationService.ts` |
| Sàng lọc có kiểm soát | FR-SCR | `slr-be/src/modules/screening`, `slr-fe/src/pages/reviewProcess/studySelection` |
| Đánh giá/trích xuất | FR-QA, FR-EXT | `slr-be/src/modules/quality-assessment`, `slr-be/src/modules/data-extraction`, frontend review-process pages |
| Tổng hợp | FR-SYN | `slr-be/src/modules/synthesis`, frontend synthesis workspace |
| Báo cáo minh bạch | FR-PRISMA | `slr-be/src/modules/prisma`, `slr-fe/src/services/prismaReportService.ts` |

## 11. Gap và quyết định cần chốt

Các điểm sau cần được Product Owner/Technical Lead xác nhận trước khi dùng SRS làm baseline nghiệm thu:

1. **API contract**: frontend hiện tham chiếu một số endpoint legacy như identification process, search execution, import batch, invitation và candidate paper; cần xác định endpoint nào là production contract hiện tại.
2. **Role contract**: backend mới dùng role string (`OWNER`, `ADMIN`, `REVIEWER`, `VIEWER`), trong khi một số frontend project guard dùng role number. Cần chuẩn hóa hoặc công bố adapter chính thức.
3. **Quality Assessment**: frontend còn tồn tại hook có dummy data; cần xác định implementation nào là production path.
4. **Storage provider**: tài liệu domain mô tả Firebase Storage, trong khi dependency/config có dấu hiệu hỗ trợ provider khác; cần chọn một source of truth.
5. **Core governance data**: frontend có module Supabase/SQL riêng; cần quyết định đây là module legacy, module độc lập hay phần bắt buộc của SRSS.
6. **Decision immutability**: cần chốt reviewer có được sửa decision sau submit hay chỉ Lead Reviewer được resolve/chỉnh final decision.
7. **Pagination target**: cần xác định ngưỡng dữ liệu bắt buộc server-side pagination cho paper pool, screening và audit log.
8. **AI data policy**: cần xác định loại metadata/full-text nào được phép gửi tới từng external provider và thời hạn lưu kết quả AI.

## 12. Lịch sử phiên bản

| Version | Date | Status | Description |
|---|---|---|---|
| 1.0.0 | 2026-09-29 | Draft | Baseline SRS tổng hợp từ codebase và tài liệu domain/API/security hiện có. |
| 1.1.0 | 2026-09-29 | Draft | Bổ sung báo cáo trạng thái triển khai, gap thực tế và thứ tự hoàn thiện. |
| 1.2.0 | 2026-09-29 | Draft | Cập nhật trạng thái checklist template, bằng chứng kiểm chứng và các gap còn lại của reviewer screening. |
| 1.3.0 | 2026-09-29 | Draft | Bổ sung full flow theo vai trò Owner/Admin, Reviewer và Viewer cùng ma trận quyền thực tế. |

## 13. Báo cáo hiện trạng triển khai

> Phần này là snapshot của codebase tại ngày 2026-09-29. Nó không thay thế các requirement ở các phần trước; mục đích là phân biệt rõ requirement đã có implementation, mới có một phần implementation và chưa làm.

### 13.1 Kết luận hiện tại

Sản phẩm đang ở trạng thái **development pilot / integration**, chưa đủ điều kiện gọi là production-ready cho toàn bộ vòng đời SLR. Backend đã có nền tảng Firebase/Firestore, authentication, RBAC, project workflow, paper repository, screening, quality assessment, extraction, synthesis và PRISMA ở nhiều mức độ khác nhau. Frontend đã có các workspace tương ứng nhưng vẫn còn một số màn hình dùng compatibility route hoặc dummy data. Study-selection checklist template hiện đã có luồng tạo phiên bản, xem chi tiết và kích hoạt phiên bản.

Các quyết định kiến trúc hiện đang được sử dụng:

1. **Một project tương ứng với một review process**; `processId` cũ chỉ còn ở một số compatibility path.
2. Backend canonical dùng URL dạng `/api/projects/:projectId/...`.
3. Một số frontend service vẫn dùng contract cũ như `/api/papers/...`, `/api/works` và các route legacy; adapter tương thích đang được giữ trong giai đoạn migration.
4. Role project chuẩn là `OWNER`, `ADMIN`, `REVIEWER`, `VIEWER`.

### 13.2 Bảng chức năng đã làm, mức độ hoàn thiện và full flow theo vai trò

| Nhóm chức năng | Trạng thái | Đã làm được | Hạn chế hiện tại |
|---|---|---|---|
| Authentication và session | 🟡 Một phần | Email/password development login, register, Firebase token verification, refresh, logout, route guard và Google login endpoint/UI đã có. | Password login hiện là dev-only; Google cần Firebase API key và Google Client ID hợp lệ; production flow chưa nghiệm thu đầy đủ. |
| RBAC và project membership | 🟡 Một phần | Có `OWNER/ADMIN/REVIEWER/VIEWER`, middleware kiểm tra project role, thành viên, invitation và quyền theo project. | Cần hoàn thiện permission test cho mọi endpoint và loại bỏ các path legacy còn bypass contract chuẩn. |
| Project management | ✅ Đã làm | Tạo, liệt kê, xem, cập nhật, xóa project; quản lý thành viên; activation từ Planning/Draft sang Identification; project setup UI. | Quy tắc Owner/Global Admin và audit cho mọi thay đổi cần được kiểm thử end-to-end đầy đủ. |
| Protocol và project setup | 🟡 Một phần | Protocol, research questions, PICOC/PICO, setup details và AI-assisted topic/PICOC/RQ endpoints đã có. | Versioning protocol, cảnh báo ảnh hưởng tới screening và dữ liệu commissioning chưa hoàn chỉnh. |
| Paper repository | 🟡 Một phần | Tạo paper, list/detail, JSON batch import, pagination cơ bản, paper status và PDF upload vào Firebase Storage. | RIS/BibTeX upload chưa có backend route/parser; CSV chưa được xác nhận; response contract canonical và legacy còn song song. |
| DOI import | ✅ Đã làm | DOI được tra Crossref trước, fallback OpenAlex khi Crossref không có; lưu metadata và import batch vào project. | Chưa có cơ chế chống import lặp an toàn ở chính bước import; cần bổ sung integration test ghi Firestore. |
| API Search | ✅ Đã làm | Crossref search qua `/api/works`, phân trang cursor, xem metadata chi tiết và đánh dấu paper đã import. | Search hiện tập trung vào Crossref; Semantic Scholar có endpoint riêng nhưng chưa hợp nhất UI/provider selector. |
| RIS import | ❌ Chưa làm | Frontend đã có chọn file, FormData và validation cơ bản. | `POST /api/papers/import/ris` hiện không tồn tại; chưa có parser, mapping metadata, import result và test. |
| BibTeX import | ❌ Chưa làm | Frontend đã có tab và FormData client. | `POST /api/papers/import/bibtex` hiện không tồn tại; chưa có parser, mapping metadata, import result và test. |
| Search source / master source | 🟡 Một phần | Có service/hook/frontend để cấu hình search source và backend có một số project paper-pool route. | Admin master-source contract và một số route legacy chưa đồng bộ; cần kiểm tra lại toàn bộ `/sources`, `/master-sources` và search execution. |
| Deduplication | 🟡 Một phần | Chuẩn hóa DOI/title, phát hiện duplicate, chạy deduplication theo project và cập nhật trạng thái paper. | Merge metadata, chọn bản ghi chính, audit decision và kiểm thử đầy đủ trên UI chưa hoàn thiện. |
| Title/abstract screening | 🟡 Một phần | Có decision, reviewer assignment, trạng thái paper, conflict và compatibility route cho study selection. | Cần xác nhận toàn bộ FE đang gọi canonical project route; chính sách sửa decision sau submit chưa được khóa rõ. |
| Screening checklist template | ✅ Đã làm | Leader có thể tạo template theo section/item, xem danh sách phiên bản, xem chi tiết và activate một phiên bản cho project; backend đã có validation, RBAC và batch deactivation phiên bản cũ. | Chưa có update/delete template; cần kiểm thử reviewer thực tế có tải đúng template Active và lưu câu trả lời checklist trong screening. |
| Full-text screening | 🟡 Một phần | Có upload PDF, paper viewer/workspace và endpoint decision/resolve. | GROBID/job status, retry, quyền xem file và luồng end-to-end cần nghiệm thu với dữ liệu thật. |
| Quality assessment | 🟡 Một phần | Backend có template, assessment và score endpoint; frontend có workspace và assignment UI. | Frontend còn `useQualityAssessment` dùng dummy data; chưa thể coi là luồng production hoàn chỉnh. |
| Data extraction | 🟡 Một phần | Backend có extraction template/record; frontend có reviewer và consensus workspace. | Export CSV/JSON, audit history, conflict/consensus và kiểm thử contract chưa hoàn tất. |
| Synthesis | 🟡 Một phần | Backend có theme và evidence API; frontend có synthesis workspace. | Một số compatibility response còn placeholder; synthesis document, preview và export chưa hoàn chỉnh. |
| PRISMA | 🟡 Gần hoàn thành | Có live calculation, report generation, list/latest/detail và snapshot route. | Cần kiểm chứng mọi count theo lifecycle paper thực tế và hoàn thiện export diagram/report. |
| AI assistance | 🟡 Một phần | Có AI setup, generate PICOC/RQ và screening assistance; provider config qua environment. | Khi thiếu API key hệ thống còn trả mock recommendation; chưa có job queue/status/retry đầy đủ. |
| GROBID/PDF processing | 🟡 Một phần | Có GROBID service và metadata extraction trong luồng upload PDF. | Chưa có pipeline bất đồng bộ chuẩn, trạng thái job bền vững và xử lý retry/timeout hoàn chỉnh. |
| Notification/collaboration | 🟡 Một phần | Có notification list, unread count và mark-as-read API; frontend có refresh/invalidation. | Realtime SignalR chưa có backend hub tương ứng; collaboration hiện chưa phải realtime đầy đủ. |
| Admin | 🟡 Một phần | Có admin dashboard, user management, audit log, project/member/template UI; checklist template đã có create/list/detail/activate. | Một số admin API như master source/settings chưa đồng bộ hoàn toàn với frontend. |
| Testing | 🟡 Một phần | Backend có 10 test files với 31 tests đang pass, bao gồm auth guard, projects, governance, deduplication, paper import mapping, PRISMA, study selection và checklist template schema. | Chưa có bộ FE E2E đầy đủ cho workflow chính; chưa có regression test cho RIS/BibTeX, checklist reviewer flow và toàn bộ role matrix. |

#### 13.2.1 Full flow theo vai trò

Phần này mô tả luồng sử dụng thực tế hiện tại. Ký hiệu `✅` là đã có implementation và đã kiểm chứng ở mức cơ bản, `🟡` là đã có một phần hoặc cần kiểm thử thêm, `❌` là chưa có implementation hoàn chỉnh.

##### 13.2.1.1 Owner/Project Administrator

| Bước | Thao tác | Trạng thái |
|---:|---|:---:|
| 1 | Đăng nhập bằng tài khoản được xác thực. | ✅ |
| 2 | Tạo project với tiêu đề, mô tả và domain nghiên cứu. | ✅ |
| 3 | Vào **Project Settings/Setup**, khai báo topic, objective, domain, PICOC/PICO và research questions. | 🟡 |
| 4 | Activate project để chuyển từ Draft/Planning sang workflow Identification. | ✅ |
| 5 | Vào workspace/library, tạo search source hoặc dùng Crossref API Search. | 🟡 |
| 6 | Import paper bằng DOI hoặc batch JSON; RIS/BibTeX hiện chưa có backend parser. | 🟡 |
| 7 | Lọc, xem metadata, kiểm tra full-text và chạy deduplication. | 🟡 |
| 8 | Chọn paper hợp lệ và chuyển paper vào review process. | ✅ |
| 9 | Tạo checklist template, tạo version và activate version áp dụng cho project. | ✅ |
| 10 | Mời/thêm thành viên, gán role và phân công paper cho reviewer. | 🟡 |
| 11 | Theo dõi tiến độ title/abstract và full-text screening. | 🟡 |
| 12 | Xem và resolve conflict, chốt final decision. | 🟡 |
| 13 | Cấu hình quality assessment/data extraction template và phân công giai đoạn tiếp theo. | 🟡 |
| 14 | Theo dõi synthesis, PRISMA live report và tạo snapshot report. | 🟡 |

Owner/Admin có quyền quản trị dữ liệu và cấu hình. Các thao tác thay đổi dữ liệu quan trọng phải được kiểm tra lại bằng audit log và permission test trước khi nghiệm thu production.

##### 13.2.1.2 Reviewer

| Bước | Thao tác | Trạng thái |
|---:|---|:---:|
| 1 | Nhận lời mời hoặc được thêm vào project với role `REVIEWER`. | ✅ |
| 2 | Đăng nhập và mở project/review process được cấp quyền. | ✅ |
| 3 | Xem danh sách paper và chỉ xử lý paper được phân công. | ✅ |
| 4 | Ở **Title & Abstract Screening**, đọc metadata/abstract và checklist Active. | 🟡 |
| 5 | Chọn `Include`, `Exclude` hoặc `Uncertain`; khi loại phải chọn exclusion reason nếu stage yêu cầu. | 🟡 |
| 6 | Chờ reviewer thứ hai; nếu có conflict thì xem trạng thái conflict nhưng không tự chốt final decision. | 🟡 |
| 7 | Ở **Full-Text Screening**, upload PDF khi được phép và đọc full-text. | 🟡 |
| 8 | Gửi quyết định full-text và lý do loại. | 🟡 |
| 9 | Thực hiện quality assessment trên paper được giao. | 🟡 |
| 10 | Nhập và submit data extraction record, kèm evidence/context nếu workspace hỗ trợ. | 🟡 |
| 11 | Tạo theme và liên kết evidence trong synthesis khi được cấp quyền. | 🟡 |
| 12 | Theo dõi tiến độ và kết quả của các paper mình được phân công. | 🟡 |

Reviewer không được sửa project setup, đổi role thành viên, activate project, resolve conflict hoặc xóa paper. Backend hiện enforce role bằng middleware; một số workspace frontend vẫn cần kiểm thử E2E và đồng bộ canonical route.

##### 13.2.1.3 Viewer

| Bước | Thao tác | Trạng thái |
|---:|---|:---:|
| 1 | Nhận quyền `VIEWER` trong project và mở project được cấp quyền. | ✅ |
| 2 | Xem project overview, protocol, PICOC/PICO và research questions. | ✅ |
| 3 | Xem paper repository, metadata, DOI, abstract và trạng thái paper. | ✅ |
| 4 | Xem nguồn tìm kiếm, filter metadata và các kết quả identification đã lưu. | 🟡 |
| 5 | Xem trạng thái screening, reviewer decisions và conflict details. | 🟡 |
| 6 | Xem checklist template/version đang Active và chi tiết template. | ✅ |
| 7 | Xem quality assessment, data extraction, synthesis và PRISMA report. | 🟡 |
| 8 | Không được import/create paper, upload PDF, submit screening, resolve conflict, sửa setup hoặc thay đổi thành viên. | ✅ |

Viewer hiện dùng cùng project workspace với quyền read-only, chưa có một dashboard Viewer riêng. Do đó cần kiểm thử thêm việc ẩn/khóa toàn bộ nút mutation ở frontend; backend mới là lớp quyết định quyền cuối cùng.

##### 13.2.1.4 Ma trận quyền thực tế

| Thao tác | Owner/Admin | Reviewer | Viewer |
|---|:---:|:---:|:---:|
| Xem project, protocol, PICOC/PICO và research questions | ✅ | ✅ | ✅ |
| Tạo/sửa project setup | ✅ | ❌ | ❌ |
| Activate project | ✅ | ❌ | ❌ |
| Tạo search source/search strategy | ✅ | ✅ | ❌ |
| Search Crossref/Semantic Scholar | ✅ | ✅ | ❌ |
| Import DOI hoặc tạo/import paper | ✅ | ✅ | ❌ |
| Xem paper repository và metadata | ✅ | ✅ | ✅ |
| Upload PDF full-text | ✅ | ✅ | ❌ |
| Chạy/resolution deduplication | ✅ | Xem/resolve theo policy | ❌ |
| Tạo/activate checklist template | ✅ | ❌ | ❌ |
| Phân công reviewer | ✅ | ❌ | ❌ |
| Submit screening decision | ✅ | ✅ | ❌ |
| Resolve screening conflict | ✅ | ❌ | ❌ |
| Tạo quality/extraction template | ✅ | ❌ | ❌ |
| Submit quality assessment/data extraction | ✅ | ✅ | ❌ |
| Tạo synthesis theme/evidence | ✅ | ✅ | ❌ |
| Xem PRISMA/report | ✅ | ✅ | ✅ |
| Quản lý thành viên và role | ✅ | ❌ | ❌ |
| Xem audit log | ✅ | Theo policy | Theo policy |

##### 13.2.1.5 Tiêu chí nghiệm thu full flow

Full flow chỉ được xem là đạt khi kiểm thử được tối thiểu các kịch bản sau:

1. Owner tạo project, hoàn tất setup, activate project và tạo review process.
2. Owner/Admin import paper bằng DOI, xử lý duplicate và chuyển paper vào process.
3. Owner/Admin tạo và activate checklist template.
4. Hai reviewer khác nhau cùng đánh giá một paper; hệ thống lưu được hai quyết định độc lập.
5. Hệ thống tạo conflict khi hai quyết định khác nhau và chỉ Owner/Admin resolve được conflict.
6. Viewer xem được dữ liệu và kết quả nhưng mọi thao tác mutation đều bị chặn ở backend.
7. Paper được include mới được chuyển sang full-text, quality assessment và data extraction theo đúng điều kiện workflow.
8. PRISMA live report và snapshot phản ánh đúng số lượng paper ở từng trạng thái.

Hiện tại các bước 1–3 đã được kiểm chứng qua UI trong project thử nghiệm. Các bước 4–8 vẫn cần test E2E đầy đủ với nhiều tài khoản và dữ liệu thật trước khi đánh dấu hoàn thành production.

### 13.3 Các chức năng chưa hoàn thiện hoặc đang chặn nghiệm thu

#### P0 — Chặn luồng SLR cơ bản

- Hoàn thiện RIS import và BibTeX import ở backend, gồm multipart route, parser, validation, metadata mapping, batch result và duplicate handling.
- Đồng bộ API contract giữa frontend và backend; xác định route canonical duy nhất, sau đó giảm dần compatibility route.
- Loại bỏ dummy data khỏi Quality Assessment và thay bằng API thật.
- Hoàn thiện production authentication: Firebase provider, Google sign-in, refresh session và tắt development fallback ngoài development/test.
- Kiểm thử và hoàn thiện liên kết giữa checklist template Active với reviewer screening; bảo đảm câu trả lời checklist được lưu và tham gia vào quyết định/loại trừ.
- Bổ sung integration/E2E test cho luồng: login → tạo project → setup → activate → import → deduplicate → screening.

#### P1 — Cần hoàn thiện trước beta

- Đồng bộ search source, master source, search strategy và search execution.
- Hoàn thiện permission/audit test cho Owner, Admin, Reviewer, Viewer.
- Hoàn thiện extraction export CSV/JSON, assessment consensus và synthesis export.
- Chuẩn hóa notification/collaboration; quyết định polling hay realtime native thay cho SignalR mock.
- Hoàn thiện job status, timeout và retry cho AI/GROBID/import lớn.

#### P2 — Nâng cao sau beta

- Citation/reference graph và snowballing bằng dữ liệu thật thay cho response rỗng/placeholder.
- Hợp nhất provider search: Crossref, Semantic Scholar, OpenAlex và các provider khác.
- AI-assisted screening/extraction có provenance, review state và policy dữ liệu rõ ràng.
- PRISMA export dạng diagram/PDF và report template hoàn chỉnh.

### 13.4 Luồng sử dụng thực tế hiện tại

```text
Đăng nhập
  → Tạo project bằng Owner/Admin
  → Project setup: topic, domain, description, PICOC/RQ nếu cần
  → Activate project
  → Vào workspace/library
  → Tìm paper bằng Crossref API Search hoặc nhập DOI
  → Kiểm tra/deduplicate
  → Phân công reviewer
  → Tạo và activate screening checklist template
  → Title/abstract screening
  → Full-text upload và screening
  → Quality assessment
  → Data extraction
  → Synthesis và PRISMA
```

Trong trạng thái hiện tại, luồng trên chạy được tốt nhất khi dùng **API Search hoặc DOI import**. Hai nhánh **RIS/BibTeX** đang dừng ở frontend vì backend chưa có endpoint tương ứng; QA, extraction, synthesis và realtime collaboration vẫn cần kiểm thử/hoàn thiện thêm trước khi xem là production workflow.

### 13.5 Bổ sung cần đưa vào baseline SRS chính thức

SRS nên giữ nguyên các requirement nghiệp vụ hiện tại nhưng cần bổ sung các quyết định sau để tránh hiểu sai phạm vi:

1. Duy trì ma trận trạng thái implementation cho từng FR: `Implemented`, `Partial`, `Not implemented`, `Blocked by configuration` sau mỗi release.
2. Danh sách API canonical và compatibility API, cùng thời hạn loại bỏ compatibility route.
3. Danh sách định dạng import được hỗ trợ chính thức: DOI/Crossref/OpenAlex hiện có; RIS/BibTeX đang pending; CSV chưa chốt.
4. Quyết định chính thức về mô hình `Project = Review Process`.
5. Chính sách production cho Google sign-in, Firebase credentials, dev auth và environment variables.
6. Tiêu chí nghiệm thu E2E tối thiểu cho từng role và từng phase SLR.
7. Quy định dữ liệu nào được gửi tới Crossref, OpenAlex, Semantic Scholar, AI provider và GROBID.
8. Tiêu chí loại bỏ dummy/mock/placeholder response trước khi chuyển sang beta.
9. Contract chính thức cho checklist template: versioning, quyền activate, cách reviewer tải template Active và schema lưu câu trả lời checklist.

### 13.6 Bằng chứng kiểm chứng snapshot

Các kết quả đã kiểm chứng tại thời điểm cập nhật tài liệu:

| Hạng mục | Kết quả |
|---|---|
| Backend typecheck | Pass (`npm run typecheck`) |
| Backend build | Pass (`npm run build`) |
| Backend automated tests | Pass: 10 test files, 31 tests |
| Project setup và activation | Đã kiểm chứng trên UI: topic/domain/objective, PICOC, activation project |
| DOI import và paper repository | Đã kiểm chứng trên UI: import DOI, hiển thị paper trong repository |
| Deduplication và chuyển paper vào process | Đã kiểm chứng trên UI: resolve duplicate và transfer paper |
| Reviewer assignment | Đã kiểm chứng trên UI: chọn paper và gán reviewer |
| Checklist template | Đã kiểm chứng trên UI: tạo template v1 và activate thành công |
| Reviewer screening hai người | Chưa kiểm chứng đầy đủ end-to-end |
| Quality assessment, data extraction, synthesis và PRISMA export | Chưa đủ bằng chứng nghiệm thu production; vẫn cần test với dữ liệu thật |
