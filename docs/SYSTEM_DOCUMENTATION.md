# Tài liệu Hệ thống Systematic Review Support System (SRSS)

## 1. Giới thiệu chung
**SRSS (Systematic Review Support System)** là hệ thống hỗ trợ thực hiện **Systematic Literature Review (SLR)** dựa trên khung chuẩn **PRISMA 2020**. Hệ thống giúp các nhóm nghiên cứu khoa học số hóa và tự động hóa các bước rà soát tài liệu, từ giai đoạn xây dựng đề cương (Protocol) đến giai đoạn xuất bản báo cáo (PRISMA flow).

---

## 2. Kiến trúc & Công nghệ

### 2.1 Front-End (`slr-fe`)
- **Ngôn ngữ & Framework:** ReactJS + Vite + TypeScript.
- **Quản lý trạng thái:** Redux Toolkit.
- **Định tuyến & Phân quyền:** React Router DOM (Hỗ trợ Protected Routes theo vai trò).
- **Giao diện:** TailwindCSS, SCSS, CSS Modules.
- **Giao tiếp API:** Axios.

### 2.2 Back-End (`slr-be`)
- **Môi trường & Ngôn ngữ:** Node.js (v18+) + TypeScript + Express.js.
- **Cơ sở dữ liệu:** Firebase Cloud Firestore (NoSQL Document-based).
- **Lưu trữ tệp:** Firebase Storage (Dành cho tài liệu PDF).
- **Xác thực:** Firebase Authentication + Custom Claims (RBAC).
- **Xác thực dữ liệu (Validation):** Zod.
- **Tích hợp bên thứ 3:**
  - **GROBID:** Phân tích cấu trúc file PDF và bóc tách dữ liệu/metadata.
  - **Semantic Scholar:** Hỗ trợ tìm kiếm bài báo khoa học trực tiếp qua API.
  - **LLMs / AI (Gemini):** Hỗ trợ gợi ý quyết định sàng lọc và trích xuất dữ liệu tự động (RAG).

---

## 3. Các Domain & Thực thể chính (Core Domains & Entities)

1. **IAM (Identity & Access Management):** Quản lý người dùng, lời mời tham gia dự án (Invitation) và phân quyền theo cấp dự án (Project Owner, Admin, Reviewer).
2. **Project & Protocol:** Quản lý dự án, câu hỏi nghiên cứu (Research Questions), cấu trúc PICO, tiêu chí chọn/loại (Inclusion/Exclusion criteria).
3. **Paper (Aggregate Root):** Quản lý vòng đời và siêu dữ liệu của từng bài báo:
   - `IMPORTED` -> `DUPLICATE` (hoặc `SCREENING_TITLE_ABSTRACT`) -> `SCREENING_FULL_TEXT` -> `INCLUDED` / `EXCLUDED`.
4. **Templates:** Các mẫu biểu đánh giá chất lượng (Quality Checklist) và biểu mẫu trích xuất dữ liệu (Extraction Form).

---

## 4. Quy trình làm việc chi tiết (Workflows)

```mermaid
flowchart TD
    A[1. Setup Protocol & Criteria] --> B[2. Identification / Search]
    B --> C[3. Deduplication]
    C --> D[4. Title & Abstract Screening]
    D --> E[5. Full-Text Screening]
    E --> F[6. Quality Assessment]
    E --> G[6. Data Extraction]
    F --> H[7. Data Synthesis]
    G --> H
    H --> I[8. Live PRISMA Report]
```

### Chi tiết từng bước:
1. **Lên kế hoạch (Protocol & Planning):**
   - Thiết lập các mục tiêu, câu hỏi nghiên cứu (Research Questions).
   - Xác định PICO (Population, Intervention, Comparison, Outcome, Context) và bộ tiêu chí sàng lọc (Inclusion & Exclusion Criteria).
2. **Thu thập tài liệu (Identification):**
   - Nhập bài báo qua các cổng tìm kiếm (như Semantic Scholar) hoặc nhập tệp hàng loạt (Import Batch: RIS, BibTeX, CSV).
3. **Loại bỏ trùng lặp (Deduplication):**
   - Tự động so khớp DOI, Tiêu đề, Tác giả để phát hiện bài báo trùng và gắn cờ `DUPLICATE`.
4. **Sàng lọc sơ bộ (Title & Abstract Screening):**
   - Đánh giá viên thực hiện cơ chế chấm ẩn danh (Double-Blind Voting) với các lựa chọn: `Include`, `Exclude`, `Uncertain`.
   - Giải quyết bất đồng ý kiến (Conflict Resolution) bởi Reviewer thứ 3 hoặc Project Leader.
5. **Sàng lọc toàn văn (Full-Text Screening):**
   - Đánh giá chi tiết dựa trên nội dung PDF.
   - Các bài báo bị loại bắt buộc phải chọn Lý do loại trừ (**Exclusion Reason**) nhằm phục vụ báo cáo PRISMA.
6. **Đánh giá chất lượng & Trích xuất dữ liệu:**
   - **Quality Assessment:** Thực hiện đánh giá rủi ro sai lệch (Risk of Bias) theo các checklist chuẩn.
   - **Data Extraction:** Trích xuất các trường dữ liệu định lượng và định tính vào bảng lưới tập trung (**Extraction Grid**), có sự hỗ trợ của GROBID/AI.
7. **Tổng hợp dữ liệu (Synthesis):**
   - Gom các bằng chứng (Evidence) theo chủ đề (Theme) để trả lời các câu hỏi nghiên cứu ban đầu.
8. **Báo cáo PRISMA (PRISMA Flowchart):**
   - Hệ thống tự động tính toán số liệu (Firestore `count()`) để vẽ lưu đồ PRISMA 2020 theo thời gian thực.

---
