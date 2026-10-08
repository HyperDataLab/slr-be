# Tổng quan Tính năng và Luồng hoạt động - Systematic Review Support System (SRSS)

**SRSS** là nền tảng web hỗ trợ thực hiện quy trình **Tổng quan Tài liệu có Hệ thống (Systematic Literature Review - SLR)** dựa trên tiêu chuẩn quốc tế **PRISMA 2020**. Hệ thống số hóa và tự động hóa toàn bộ các bước nghiên cứu: từ giai đoạn xây dựng đề cương (Protocol) đến giai đoạn xuất bản báo cáo (PRISMA flow).

---

## 1. Kiến trúc Kỹ thuật (Technical Architecture)

- **Frontend (`slr-fe`)**: React 18, TypeScript, Vite, Redux Toolkit, React Router DOM, TailwindCSS & SCSS.
- **Backend (`slr-be`)**: Node.js (v18+), Express.js, TypeScript.
- **Cơ sở dữ liệu**: Firebase Cloud Firestore (NoSQL Document-based).
- **Lưu trữ tệp tin**: Firebase Storage (dành cho các tệp PDF học thuật).
- **Xác thực & Bảo mật (IAM)**: Firebase Authentication + Custom Claims phân quyền Role-Based Access Control (RBAC). Hỗ trợ hệ thống Dev Auth (Mock login) cho môi trường kiểm thử.
- **Tích hợp bên thứ ba**:
  - **GROBID**: Dịch vụ bóc tách cấu trúc tài liệu PDF (tiêu đề, tóm tắt, tác giả, DOI).
  - **Semantic Scholar & Crossref API**: Tìm kiếm và nạp metadata bài báo học thuật theo thời gian thực.
  - **Google Gemini Generative AI**: Trợ lý AI hỗ trợ gợi ý tiêu chí PICO-C, câu hỏi nghiên cứu (RQs) và gợi ý quyết định sàng lọc bài báo (Screening assistance).

---

## 2. Hệ thống Phân quyền (Role-Based Access Control - RBAC)

Hệ thống quản lý quyền theo 2 cấp độ:

### 2.1 Cấp Toàn hệ thống (Global Role)
- **`ADMIN`**: Quản trị viên hệ thống, quản lý người dùng, cấu hình nguồn dữ liệu dùng chung (Master Sources), theo dõi toàn bộ Audit Log của hệ thống.
- **`USER`**: Người dùng bình thường, có thể tạo hoặc được mời vào các dự án SLR.

### 2.2 Cấp Dự án (Project-Centric Roles)
- **`OWNER`**: Người tạo dự án, sở hữu toàn quyền quản lý dự án (xóa dự án, cấu hình, quản lý thành viên).
- **`ADMIN` / `LECTURER`**: Giảng viên / Quản lý đề tài. Có quyền phê duyệt đề cương, phân công bài báo cho người đánh giá, kích hoạt quy trình, xem và **giải quyết bất đồng ý kiến (Conflict Resolution)**.
- **`REVIEWER`**: Đánh giá viên. Thực hiện các thao tác chấm bài: sàng lọc (Title/Abstract, Full-text), đánh giá chất lượng (QA), trích xuất dữ liệu (Data Extraction). Hoạt động dưới cơ chế mù kép (Double-blind) nên không được xem quyết định của người khác trước khi có đồng thuận.

---

## 3. Toàn bộ Chức năng theo Phân hệ (Features & Modules)

### 3.1 Phân hệ Xác thực & Quản trị Dự án (Auth, Users, Projects, Invitations)
- **Quản lý Đăng nhập & Người dùng**: Hỗ trợ đăng nhập Google, đồng bộ hồ sơ vào Firestore, chỉnh sửa profile, đổi trạng thái tài khoản.
- **Quản lý Dự án (Projects CRUD)**: Tạo dự án mới (với domain, mô tả, tên đề tài). Theo dõi vòng đời dự án qua các trạng thái: `PLANNING` ➔ `IDENTIFICATION` ➔ `SCREENING` ➔ `EXTRACTION` ➔ `SYNTHESIS` ➔ `COMPLETED`.
- **Mời thành viên (Project Invitations)**: Gửi lời mời qua email, chấp nhận/từ chối lời mời. Tự động thêm thành viên vào subcollection `projects/{projectId}/members`.
- **Lưu vết & Thông báo (Audit Logs & Notifications)**: Tự động ghi lại mọi hành vi thay đổi dữ liệu quan trọng (Audit log 2 cấp: hệ thống và dự án). Cung cấp hệ thống chuông thông báo cho người dùng.

### 3.2 Phân hệ Kế hoạch & Trợ lý AI Khởi tạo (Protocol & AI Setup)
- **AI-Assisted Setup Wizard**:
  - Nhập chủ đề nghiên cứu (Research Topic).
  - AI phân tích topic để đề xuất mục tiêu (Objective) và lĩnh vực (Domain).
  - AI tự động sinh khung **PICO-C** (Population, Intervention, Comparator, Outcome, Context).
  - AI tự động gợi ý danh sách các **Câu hỏi nghiên cứu (Research Questions - RQs)**.
- **Quản lý Protocol**: Thiết lập và lưu trữ bộ tiêu chí tuyển chọn (Inclusion Criteria) và tiêu chí loại trừ (Exclusion Criteria) chuẩn hóa.
- **Master Sources**: Danh mục các nguồn dữ liệu học thuật tiêu chuẩn (IEEE, ACM, Scopus, PubMed, Web of Science, Crossref, Semantic Scholar, OpenAlex).
- **Import protocol từ OSF GSRRF Markdown**:
  - Nhận file `.md`, `.markdown` hoặc `.txt` qua `POST /api/projects/from-osf-file`.
  - Quét toàn bộ 65 section `GSRRF-1` đến `GSRRF-65`, giữ nguyên nội dung section trong protocol để không làm mất thông tin ngoài các trường UI hiện có.
  - Tự động ánh xạ title, subjects, background, câu hỏi nghiên cứu, inclusion/exclusion criteria, biến nghiên cứu, search databases, review stages, extraction entities và quality-assessment criteria.
  - Trả về `scan` summary gồm số section đã đọc, section bị thiếu và section còn chứa placeholder `AUTHOR TO COMPLETE/CONFIRM`; các cảnh báo này không chặn việc tạo project.
  - Tự động tạo một commissioning document với loại `OSF_GSRRF_MARKDOWN` và một timeline event `OSF_REGISTRATION_IMPORTED`, để phần Documents và Timeline của project phản ánh lần import.
  - Các section thiếu hoặc placeholder vẫn phải được hoàn thiện thủ công trước khi coi protocol là sẵn sàng cho screening.

### 3.3 Phân hệ Thu thập & Kho bài báo (Identification & Paper Pool)
- **Nạp bài báo đa nguồn (Paper Import)**:
  - Nhập tự động qua **DOI** từ nguồn Crossref / OpenAlex.
  - Tìm kiếm và nhập trực tiếp qua API của **Semantic Scholar**.
  - Nhập hàng loạt qua tệp tin chuẩn học thuật: `.RIS`, `.BibTeX`, `.CSV`.
- **Kho bài báo (Paper Pool)**: Quản lý tập trung toàn bộ bài báo của dự án. Cung cấp bộ lọc đa chiều (Nguồn, Năm xuất bản, Trạng thái DOI, Trạng thái có Full-text) và lưu cấu hình bộ lọc (Filter Settings).
- **Quản lý Toàn văn (Full-text PDF)**: Tải lên tệp PDF bài báo vào Firebase Storage. Tự động gọi **GROBID** để đọc nội dung file PDF, trích xuất siêu dữ liệu (Title, Abstract, DOI) nếu bài báo bị thiếu thông tin.

### 3.4 Phân hệ Loại bỏ Trùng lặp (Deduplication)
- **Tự động đối chiếu (Automated Matching)**:
  - Đối chiếu DOI chuẩn hóa (Độ tin cậy 100%).
  - Đối chiếu Tiêu đề (Fuzzy string matching loại bỏ ký tự đặc biệt) kết hợp Năm xuất bản (Độ tin cậy 95%).
- **Xử lý trùng lặp thủ công (Manual Resolution)**: Giao diện so sánh 2 bản ghi song song (Side-by-side comparison). Quản trị viên đưa ra quyết định: Xác nhận trùng (bản ghi bị gán cờ `DUPLICATE` và ẩn khỏi các bước tiếp theo) hoặc Bác bỏ trùng.

### 3.5 Phân hệ Sàng lọc & Đánh giá Mù kép (Study Selection & Screening)
Quy trình gồm 2 giai đoạn kế tiếp:
1. **Sàng lọc Tiêu đề & Tóm tắt (Title & Abstract Screening)**.
2. **Sàng lọc Toàn văn (Full-Text Screening)** dựa trên nội dung tệp PDF.

- **Cơ chế Đánh giá Mù kép (Double-blind Consensus)**:
  - Phân công ngẫu nhiên 2 Reviewers độc lập cho mỗi bài báo.
  - Reviewer chỉ có thể chọn: `INCLUDE` (Đồng ý), `EXCLUDE` (Loại bỏ), hoặc `UNCERTAIN` (Chưa chắc chắn).
  - Khi chọn `EXCLUDE`, Reviewer bắt buộc phải chỉ định **Lý do loại trừ (Exclusion Reason)** từ thư viện chuẩn.
  - Hệ thống giấu hoàn toàn kết quả chấm của Reviewer này đối với Reviewer kia để đảm bảo tính khách quan khoa học.
- **Tự động tính toán đồng thuận**:
  - Nếu cả 2 cùng `INCLUDE`: Bài báo tự động chuyển sang vòng tiếp theo (Full-text hoặc Included).
  - Nếu cả 2 cùng `EXCLUDE`: Bài báo bị loại (`EXCLUDED`).
  - Nếu có ý kiến trái chiều hoặc có `UNCERTAIN`: Đánh dấu cờ `CONFLICT`.
- **Giải quyết Bất đồng (Conflict Resolution)**: Project Leader / Lecturer sẽ vào hàng đợi xung đột, xem ý kiến của cả 2 Reviewer và đưa ra quyết định cuối cùng (Final Decision).
- **Hỗ trợ từ AI (Screen-assist)**: Reviewer có thể bấm nút xin ý kiến của AI Gemini. AI sẽ đối chiếu tiêu chí Inclusion/Exclusion của Protocol với Abstract bài báo để đưa ra gợi ý, lý do giải thích và điểm tin cậy.

### 3.6 Phân hệ Đánh giá Chất lượng (Quality Assessment - QA)
- **Checklist Templates**: Cho phép tạo các bộ câu hỏi thẩm định nguy cơ sai lệch (Risk of Bias) kèm thang điểm (Max Score) và trọng số (Weight).
- **Thực hiện đánh giá**: Reviewer chấm điểm từng tiêu chí cho các bài báo đã lọt vào vòng trong (INCLUDED). Hệ thống tự động tính điểm tổng và lưu lịch sử đánh giá.

### 3.7 Phân hệ Trích xuất Dữ liệu (Data Extraction)
- **Mẫu trích xuất động (Dynamic Extraction Forms)**: Thiết lập biểu mẫu gồm nhiều loại trường dữ liệu (Văn bản, Số, Lựa chọn đơn, Đa lựa chọn, Boolean).
- **Reviewer Workspace & Consensus**: Không gian trích xuất hiển thị song song với panel xem PDF. Hỗ trợ nhập liệu độc lập và đối chiếu đồng thuận (Consensus) giữa các Reviewer.
- **Extraction Grid (Bảng dữ liệu tập trung)**: Hiển thị ma trận dữ liệu toàn bộ bài báo dạng Spreadsheet (Google Sheet/Excel thu nhỏ). Hỗ trợ chỉnh sửa nhanh tại ô (In-place edit) và xuất dữ liệu ra file `.CSV`.

### 3.8 Phân hệ Tổng hợp Bằng chứng (Thematic Synthesis)
- **Chủ đề & Bằng chứng (Themes & Evidence)**: Tạo các nhóm chủ đề bám sát các Câu hỏi nghiên cứu (RQs) ban đầu.
- **Liên kết bằng chứng**: Trích dẫn các đoạn văn (excerpts) và kết luận rút ra từ các bài báo đã được chấp thuận đưa vào các chủ đề tương ứng để phục vụ viết báo cáo khoa học.

### 3.9 Phân hệ Báo cáo PRISMA (PRISMA 2020 Reporting)
- **Live Statistics**: Tự động tính toán số lượng thời gian thực bằng truy vấn Firestore `.count()`:
  - Số lượng bài tìm thấy qua các nguồn.
  - Số lượng bài loại bỏ do trùng lặp.
  - Số lượng bài sàng lọc sơ bộ & Số lượng bài bị loại.
  - Số lượng bài truy xuất toàn văn & Số lượng bài không lấy được PDF.
  - Số lượng bài sàng lọc toàn văn & Thống kê chi tiết theo từng lý do loại.
  - Số lượng bài báo cuối cùng được đưa vào tổng hợp.
- **Snapshot Reports**: Lưu các bản chụp số liệu PRISMA bất biến (Snapshots) kèm ghi chú phục vụ nghiệm thu và đính kèm báo cáo khoa học.
- **PRISMA Statement Checklist**: Cung cấp biểu mẫu kiểm tra 27 tiêu chí PRISMA 2020 và hỗ trợ xuất báo cáo Word (.docx).

---

## 4. Luồng Hoạt động Tổng thể của Hệ thống (End-to-End Workflow)

```mermaid
flowchart TD
    subgraph Phase1 [Giai đoạn 1: Chuẩn bị & Lập kế hoạch]
        A[Khởi tạo Dự án] --> B[AI Setup Wizard\nGợi ý PICO & RQs]
        B --> C[Phê duyệt Protocol\nChốt RQs & Tiêu chí Chọn/Loại]
    end

    subgraph Phase2 [Giai đoạn 2: Thu thập & Loại trùng]
        C --> D[Tìm kiếm & Nhập bài báo\nCrossref / Semantic Scholar / RIS / BibTeX]
        D --> E[Thuật toán Deduplication\nSo khớp DOI & Title/Year]
        E -->|Bản ghi trùng lặp| E1[Cờ DUPLICATE: Loại khỏi quy trình]
        E -->|Nghi ngờ trùng| E2[Hàng đợi duyệt trùng lặp thủ công]
        E2 -->|Xác nhận trùng| E1
        E2 -->|Không trùng| F[Bài báo đủ điều kiện sàng lọc]
        E -->|Không trùng| F
    end

    subgraph Phase3 [Giai đoạn 3: Sàng lọc Title/Abstract]
        F --> G[Sàng lọc Tiêu đề & Tóm tắt\nDouble-blind: 2 Reviewers độc lập]
        G -.->|Tùy chọn| G_AI[AI Gemini Gợi ý quyết định]
        G --> H{Đồng thuận?}
        H -- Có (Cùng Exclude) --> H1[Loại trừ + Lưu Lý do]
        H -- Không / Uncertain --> H2[Xung đột: Conflict Resolution\nLead quyết định]
        H2 -- Quyết định Exclude --> H1
        H2 -- Quyết định Include --> I[Sàng lọc Toàn văn]
        H -- Có (Cùng Include) --> I
    end

    subgraph Phase4 [Giai đoạn 4: Sàng lọc Toàn văn Full-Text]
        I --> J[Tải lên PDF Full-Text\nGROBID bóc tách metadata]
        J --> K[Sàng lọc Toàn văn\nDouble-blind: 2 Reviewers độc lập]
        K --> L{Đồng thuận?}
        L -- Có (Cùng Exclude) --> L1[Loại trừ + Bắt buộc lưu Exclusion Reason]
        L -- Không / Uncertain --> L2[Xung đột: Lead giải quyết]
        L2 -- Quyết định Exclude --> L1
        L2 -- Quyết định Include --> M[Danh sách Bài báo Đạt chuẩn: INCLUDED]
        L -- Có (Cùng Include) --> M
    end

    subgraph Phase5 [Giai đoạn 5: Đánh giá, Trích xuất & Báo cáo]
        M --> N[Đánh giá Chất lượng QA\nChấm điểm Risk of Bias theo Template]
        M --> O[Trích xuất Dữ liệu Extraction\nReviewer nhập liệu, Consensus & Grid matrix]
        N --> P[Tổng hợp Dữ liệu Synthesis\nGom Evidence vào Themes theo RQs]
        O --> P
        P --> Q[Báo cáo Lưu đồ PRISMA 2020\nLive Dashboard & Immutable Snapshots]
    end
```

---

## 5. Bảng trạng thái Vòng đời Bài báo (Paper Lifecycle State Machine)

| Trạng thái (`status`) | Ý nghĩa nghiệp vụ | Hành động tiếp theo có thể xảy ra |
|---|---|---|
| `IMPORTED` | Bài báo mới được nạp vào hệ thống | Chạy thuật toán Deduplication |
| `DUPLICATE` | Bài báo bị xác định trùng với bài báo khác | Bị loại bỏ khỏi các giai đoạn sau |
| `SCREENING_TITLE_ABSTRACT` | Đang trong giai đoạn sàng lọc Tiêu đề & Tóm tắt | Reviewer 1 & 2 bỏ phiếu (`INCLUDE`/`EXCLUDE`) |
| `CONFLICT` (`isConflict: true`) | Hai reviewer có quyết định trái ngược nhau | Quản lý dự án vào giải quyết bất đồng (`resolveConflict`) |
| `SCREENING_FULL_TEXT` | Đã vượt qua vòng 1, đang chờ thẩm định toàn văn PDF | Upload PDF và Reviewer bỏ phiếu toàn văn |
| `EXCLUDED` | Bài báo bị loại bỏ khỏi nghiên cứu | Lưu trữ kèm `exclusionReasonId` phục vụ báo cáo PRISMA |
| `INCLUDED` | Bài báo chính thức vượt qua toàn bộ các vòng sàng lọc | Đưa vào Đánh giá chất lượng (QA), Trích xuất dữ liệu, Tổng hợp |
