# SLR Artifacts A1–A10: luồng hoạt động

Tài liệu này mô tả **đường đi để 10 artifact chạy được**, từ lúc nhập paper đến lúc leader review kết quả.
Đặc tả kỹ thuật chi tiết (schema, corpus, A3 profile) nằm ở [SLR_ARTIFACTS.md](./SLR_ARTIFACTS.md).

> Các sơ đồ dùng Mermaid, hiển thị được trên GitHub, VS Code (cần extension Markdown Preview Mermaid) và hầu hết trình xem Markdown.

**Bảng màu dùng trong tài liệu**

| Màu | Ý nghĩa |
|---|---|
| 🟦 Xanh dương | Phase / bước của quy trình review (đã có từ trước) |
| 🟩 Xanh lá | Module SLR Artifacts (phần mới) |
| 🟨 Vàng | Điều kiện, dữ liệu đầu vào, cảnh báo |
| 🟪 Tím | Artifact được tính từ artifact khác |
| 🟥 Đỏ | Lỗi, bị chặn, bị từ chối |
| ⬜ Xám | Lưu trữ, hệ thống |

---

## 1. Bức tranh tổng thể

Artifact được sinh cho **cả project** (không phải từng paper), từ dữ liệu của các phase trước.

```mermaid
flowchart LR
    A["Identification<br/>nhập và loại trùng paper"]:::phase --> B["Study Selection<br/>chọn paper INCLUDED"]:::phase
    B --> C["Data Extraction<br/>2 reviewer + consensus"]:::phase
    C --> D["Quality Assessment<br/>chấm chất lượng từng paper"]:::phase
    D --> E["Synthesis<br/>theme + evidence + RQ finding"]:::phase
    E --> F{{"Leader bấm<br/>Generate A1–A10"}}:::artifact
    F --> G["1 run mới<br/>A1 … A10 + corpus"]:::artifact
    G --> H["Xem từng artifact<br/>Validate A3 · Approve · Reject"]:::artifact

    classDef phase fill:#dbeafe,stroke:#2563eb,color:#1e3a8a,stroke-width:2px
    classDef artifact fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
```

**Ý chính**

- Đầu vào của artifact là **paper INCLUDED**, **extraction consensus**, **quality assessment** và **theme kèm evidence** của Synthesis.
- Vì vậy nút Generate nằm trong phase **Synthesis**, không nằm ở từng paper.
- Mỗi lần Generate tạo **một run mới**, run cũ được giữ lại để so sánh.

---

## 2. Điểm vào trên giao diện

```mermaid
flowchart TD
    P["Trang project<br/>/projects/{projectId}/overview"]:::phase
    PR["Process overview<br/>/projects/{projectId}/processes/{processId}"]:::phase
    S0["Synthesis chưa Start<br/>màn 'Start synthesis module'"]:::warn
    S1["Synthesis Overview<br/>.../synthesis/overview"]:::phase
    CARD["Card 'SLR Artifacts (A1–A10)'"]:::artifact
    TAB["Tab 'SLR Artifacts'<br/>.../synthesis/artifacts"]:::artifact
    BTN{{"Nút 'Generate A1–A10'<br/>(chỉ Leader)"}}:::artifact
    DE["Data Extraction<br/>/projects/{projectId}/extraction"]:::phase
    BAN["Banner 'All N papers are extracted'<br/>+ link 'Open SLR artifacts'"]:::artifact

    P -->|"thẻ B Conducting / Review workspace"| PR
    PR -->|"thẻ STEP 04 Synthesis<br/>(bị Locked đến khi phase trước xong)"| S0
    S0 -->|"Start synthesis module<br/>cần ≥ 1 research question"| S1
    PR -->|"khi đã mở khóa"| S1
    S1 --> CARD --> TAB
    S1 -->|"tab trên thanh điều hướng"| TAB
    TAB --> BTN
    DE -->|"khi mọi paper completed"| BAN --> TAB

    classDef phase fill:#dbeafe,stroke:#2563eb,color:#1e3a8a,stroke-width:2px
    classDef artifact fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
    classDef warn fill:#fef9c3,stroke:#ca8a04,color:#713f12,stroke-width:2px
```

| Trang | Đường dẫn | Ai thấy |
|---|---|---|
| Tab SLR Artifacts | `/projects/{projectId}/processes/{processId}/synthesis/artifacts` | Thành viên project |
| Nút Generate | cùng trang, góc trên bên phải | **Chỉ Leader (OWNER)** |
| Banner ở Data Extraction | `/projects/{projectId}/extraction` | Khi mọi paper đã `completed` |
| Link của banner | `/projects/{projectId}/synthesis/artifacts` (có bước chọn process) | Thành viên project |

`processId` có dạng `rp_{projectId}`. Dữ liệu artifact chỉ phụ thuộc `projectId`.

---

## 3. Điều kiện để thấy và dùng được nút Generate

```mermaid
flowchart TD
    Q0{"Đăng nhập là<br/>Leader của project?"}:::cond
    Q1{"Các phase trước<br/>đã Completed?"}:::cond
    Q2{"Project có<br/>research question?"}:::cond
    Q3{"Synthesis đã Start?"}:::cond
    OK["✅ Thấy nút Generate A1–A10"]:::ok
    N0["Reviewer: chỉ xem,<br/>không có nút Generate / Reject / Approve"]:::bad
    N1["Thẻ STEP 04 Synthesis bị Locked"]:::bad
    N2["Modal Start báo:<br/>'Create at least one question…'"]:::bad
    N3["Chỉ thấy 'Start synthesis module'"]:::bad

    Q0 -- "không" --> N0
    Q0 -- "có" --> Q1
    Q1 -- "chưa" --> N1
    Q1 -- "rồi" --> Q2
    Q2 -- "chưa" --> N2
    Q2 -- "có" --> Q3
    Q3 -- "chưa" --> N3
    Q3 -- "rồi" --> OK

    classDef cond fill:#fef9c3,stroke:#ca8a04,color:#713f12,stroke-width:2px
    classDef ok fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:2px
```

> **Lưu ý về ràng buộc.** Việc "Locked" và "Start synthesis" do **FE và quy trình review** chặn.
> BE artifacts **không kiểm tra** phase: `POST /runs` vẫn chạy được khi Synthesis chưa start (đã thử trên emulator).
> Hiện **chưa có** ràng buộc "chỉ sinh sau khi mọi RQ finding đã Finalized". Card ở Synthesis Overview chỉ đổi chữ thành
> *"Synthesis complete · ready to generate"* và nút Generate không bị khóa.

---

## 4. Chuyện gì xảy ra khi bấm Generate

```mermaid
sequenceDiagram
    autonumber
    actor L as Leader
    participant UI as FE (tab SLR Artifacts)
    participant API as BE /synthesis/artifacts
    participant DB as Firestore

    L->>UI: Bấm "Generate A1–A10"
    rect rgb(220, 252, 231)
    UI->>API: GET /corpus (chỉ khi mở form)
    API->>DB: đọc paper, extraction, theme, evidence
    API-->>UI: research question + field + role (để điền form)
    L->>UI: chọn tùy chọn (A3 mode, RQ, nhóm A5, gap map…)
    end
    rect rgb(219, 234, 254)
    UI->>API: POST /runs {a3Mode, gapMap, ...}
    Note over API: OWNER mới được gọi
    API->>DB: loadCorpusSource: paper INCLUDED, consensus,<br/>QA, synthesisThemes/evidence, protocol
    API->>API: buildArtifactCorpus (corpus + hash)
    API->>API: kiểm tra tùy chọn (field/RQ có tồn tại)
    API->>API: sinh A1–A10 theo thứ tự phụ thuộc
    end
    rect rgb(243, 244, 246)
    API->>DB: ghi corpus + 10 payload (chia chunk, có content hash)
    API->>DB: ghi run record (ghi sau cùng)
    end
    API-->>UI: { run, artifacts }
    UI->>UI: chọn run mới, hiển thị tab A1
    UI->>API: GET /runs/{runId}/artifacts/{A1..A10}
    API->>DB: đọc payload, kiểm tra hash
    API-->>UI: artifact + review_status hiện tại
```

Lỗi hay gặp ở bước này:

| Mã lỗi (BE) | Nguyên nhân |
|---|---|
| `UNKNOWN_FIELD` | Field trong `fieldRoles` hoặc `gapMap` không có trong template |
| `UNKNOWN_RESEARCH_QUESTION` | `researchQuestionId` không thuộc protocol |
| `ARTIFACT_RUN_INVALID_INPUT` | Body có khóa lạ hoặc giá trị sai (ví dụ `sparseThreshold` ngoài 1–20) |
| `ARTIFACT_HASH_MISMATCH` | Payload đã lưu bị sửa, không khớp hash |

---

## 5. Thứ tự sinh và quan hệ giữa 10 artifact

```mermaid
flowchart TD
    CORPUS[("Corpus<br/>paper · extraction · QA · theme · evidence · protocol")]:::store

    CORPUS --> A3["A3 Scientific Argument Graph"]:::artifact
    CORPUS --> A1["A1 Knowledge Synthesis Matrix"]:::artifact
    CORPUS --> A2["A2 Research Landscape Taxonomy"]:::artifact
    CORPUS --> A4["A4 Evidence Quality & Confidence"]:::artifact
    CORPUS --> A5["A5 Context–Conditions–Outcomes"]:::artifact
    CORPUS --> A6["A6 Mechanism–Moderator Map"]:::artifact
    CORPUS --> A8["A8 Evidence Gap Map"]:::artifact

    A3 --> A7["A7 Contradiction & Uncertainty"]:::derived
    A4 --> A7
    A1 --> A9["A9 Research Agenda"]:::derived
    A4 --> A9
    A7 --> A9
    A8 --> A9

    A1 --> A10["A10 Traceability & Reproducibility"]:::derived
    A2 --> A10
    A3 --> A10
    A4 --> A10
    A5 --> A10
    A6 --> A10
    A7 --> A10
    A8 --> A10
    A9 --> A10
    TRACE[("Protocol · audit log · các run trước")]:::store --> A10

    classDef store fill:#f3f4f6,stroke:#6b7280,color:#111827,stroke-width:2px
    classDef artifact fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
    classDef derived fill:#ede9fe,stroke:#7c3aed,color:#4c1d95,stroke-width:2px
```

- 🟩 **Tính trực tiếp từ corpus:** A1, A2, A3, A4, A5, A6, A8.
- 🟪 **Tính từ artifact khác:** A7 (dùng A3 và A4), A9 (dùng A1, A4, A7, A8), A10 (liệt kê A1–A9).
- Vì vậy A10 chỉ ghi manifest cho **9 artifact** (A1–A9). Đây là chủ đích, không phải lỗi.

### Mỗi artifact cần dữ liệu gì để có nội dung

| Artifact | Cần có | Nếu thiếu thì |
|---|---|---|
| A1 Knowledge Synthesis Matrix | Theme + evidence đã liên kết ở Synthesis | Báo "No synthesis groups" |
| A2 Research Landscape | Field **select** trong template extraction (cho chiều phân loại). Năm, venue lấy từ paper | Chiều phân loại = 0, các thống kê theo năm và venue vẫn có |
| A3 Argument Graph | Theme + evidence. Chế độ AI cần cấu hình AI provider | Graph rỗng hoặc lỗi từ provider |
| A4 Evidence Quality | Bản đánh giá QA của reviewer | Toàn bộ `NOT_ASSESSED` |
| A5 Context–Conditions–Outcomes | Field có role intervention, outcome, context, population… | 0 nhóm, mọi study "ungrouped" |
| A6 Mechanism–Moderator Map | Field có role mechanism, moderator, intervention, outcome | 0 node, 0 quan hệ |
| A7 Contradiction & Uncertainty | Kết quả của A3 và A4 | Chỉ còn mục "uncertainty" |
| A8 Evidence Gap Map | Hai chiều (hàng, cột) từ form hoặc field select | "Dimensions are not configured" |
| A9 Research Agenda | Kết quả của A1, A4, A7, A8 | Danh sách rỗng hoặc ít mục |
| A10 Traceability | Protocol, audit log, các run trước | Decision log rỗng |

> **Template extraction chuẩn** (5 field text) **không có** field select hay field PICOC, nên với nó A2 (chiều phân loại), A5 và A6 **trống là đúng thiết kế**.
> Để thấy đủ nội dung cần template có field select và các field Intervention, Outcome, Context, Mechanism, Moderator.
> Role được nhận diện theo tên field tiếng Anh (ví dụ "Intervention", "Outcome") hoặc gán thủ công ở mục *Advanced: field roles* trong form.

---

## 6. Review sau khi sinh

```mermaid
flowchart LR
    G["Vừa sinh<br/>unreviewed hoặc<br/>needs_human_review"]:::artifact
    V{"validation_status<br/>= invalid?"}:::cond
    AP["approved"]:::ok
    RJ["rejected"]:::bad
    BLOCK["Approve bị chặn<br/>ARTIFACT_INVALID"]:::bad

    G --> V
    V -- "không" --> AP
    V -- "có" --> BLOCK
    G -->|"Reject (kèm ghi chú ≤ 2000 ký tự)"| RJ
    BLOCK -.->|"Reject vẫn được"| RJ
    AP -.->|"Reject sau đó"| RJ
    RJ -.->|"Approve sau đó (nếu không invalid)"| AP

    classDef artifact fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
    classDef cond fill:#fef9c3,stroke:#ca8a04,color:#713f12,stroke-width:2px
    classDef ok fill:#bbf7d0,stroke:#15803d,color:#14532d,stroke-width:2px
    classDef bad fill:#fee2e2,stroke:#dc2626,color:#7f1d1d,stroke-width:2px
```

- Mỗi quyết định được ghi vào `reviews` của run (người review, thời gian, ghi chú) và hiện ở **lịch sử review**.
- Review chỉ đổi trạng thái của run, **không sửa** nội dung artifact (nội dung có content hash).
- **Validate A3** (panel "Validate an edited graph") chỉ **kiểm tra** graph đã chỉnh so với corpus của run, **không lưu**.

---

## 7. Ai được làm gì

```mermaid
flowchart TD
    subgraph Leader["Leader (OWNER)"]
        L1["Generate run (POST /runs)"]
        L2["Approve / Reject (POST …/review)"]
    end
    subgraph Member["Mọi thành viên project"]
        M1["Xem danh sách run, từng artifact, corpus"]
        M2["Xem lịch sử review"]
        M3["Validate A3 (POST /a3/validate), xem schema A3"]
    end
    subgraph Outsider["Không phải thành viên"]
        O1["Bị chuyển về danh sách project<br/>hoặc nhận 403 từ API"]
    end

    classDef a fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef b fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef c fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    class L1,L2 a
    class M1,M2,M3 b
    class O1 c
```

---

## 8. API (base: `/api/projects/{projectId}/synthesis/artifacts`)

| Method | Đường dẫn | Quyền | Việc |
|---|---|---|---|
| `POST` | `/runs` | OWNER | Sinh A1–A10 thành một run |
| `GET` | `/runs` | MEMBER | Danh sách run (mới nhất trước) |
| `GET` | `/runs/{runId}` | MEMBER | Chi tiết một run |
| `GET` | `/runs/{runId}/artifacts/{A1..A10 \| corpus}` | MEMBER | Đọc một artifact hoặc corpus của run |
| `POST` | `/runs/{runId}/artifacts/{A1..A10}/review` | OWNER | `{decision: APPROVED \| REJECTED, note?}` |
| `GET` | `/corpus` | MEMBER | Corpus tính trực tiếp (không lưu), dùng cho form |
| `POST` | `/a3/validate` | MEMBER | Kiểm tra một graph A3 |
| `GET` | `/schemas/a3` | MEMBER | JSON Schema của A3 |

Phản hồi có dạng `{ success, isSuccess, data, message }`.

---

## 9. Chạy thử trên máy (emulator)

```mermaid
flowchart TD
    S1["1. Bật Firestore emulator + BE + FE"]:::sys
    S2["2. Seed project demo<br/>npx tsx src/scripts/seed-slr-artifacts-demo.ts rich"]:::step
    S3["3. Hoàn tất các phase trước<br/>npx tsx src/scripts/seed-synthesis-ready.ts proj_slr_artifacts_rich"]:::step
    S4["4. Start Synthesis, tạo theme + evidence,<br/>Finalize RQ finding<br/>(UI hoặc API synthesis)"]:::step
    S5["5. Đăng nhập nút 'Leader'"]:::step
    S6["6. Mở tab SLR Artifacts → Generate A1–A10"]:::artifact
    S7["7. Xem 10 tab, thử Approve / Reject / Validate A3"]:::artifact

    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7

    classDef sys fill:#f3f4f6,stroke:#6b7280,color:#111827,stroke-width:2px
    classDef step fill:#dbeafe,stroke:#2563eb,color:#1e3a8a,stroke-width:2px
    classDef artifact fill:#dcfce7,stroke:#16a34a,color:#14532d,stroke-width:2px
```

Lệnh chạy trong thư mục `slr-be`. Hai script seed **chỉ chạy khi có `FIRESTORE_EMULATOR_HOST`** và không gọi Firebase Auth.

- Biến thể mặc định (`proj_slr_artifacts_demo`) dùng template chuẩn, nên A2 (chiều phân loại), A5, A6 sẽ trống.
- Biến thể `rich` (`proj_slr_artifacts_rich`) có template giàu hơn và dữ liệu QA, nên cả 10 tab đều có nội dung.
- Dữ liệu emulator có thể bị mất nếu emulator khởi động lại và nạp bản export cũ. Khi đó seed lại.

---

## 10. Xử lý sự cố nhanh

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| Không thấy tab SLR Artifacts | Synthesis chưa Start | Start Synthesis (cần ≥ 1 research question) |
| Thẻ Synthesis bị Locked | Phase trước chưa Completed | Hoàn tất Study Selection, Data Extraction, Quality Assessment |
| Không thấy nút Generate | Không phải Leader | Đăng nhập bằng tài khoản Leader của project |
| "No artifact runs yet" | Chưa Generate lần nào | Bấm Generate A1–A10 |
| A2, A5, A6 trống | Template không có field select / PICOC | Dùng template giàu hơn hoặc gán role ở *Advanced* |
| A4 toàn NOT_ASSESSED | Chưa có đánh giá QA | Chấm QA cho các paper |
| A8 "Dimensions are not configured" | Chưa chọn hàng và cột | Generate lại, chọn Gap map rows và columns |
| Form báo "Choose both gap map rows and columns…" | Chỉ chọn một phía | Chọn đủ cả hai hoặc bỏ trống cả hai |
| Generate lỗi `UNKNOWN_FIELD` | Field không còn trong template | Mở lại form, chọn lại từ danh sách |
| A3 chế độ AI lỗi | Chưa cấu hình AI provider | Dùng chế độ Deterministic hoặc cấu hình `AI_*` |

---

## 11. Giới hạn hiện tại

- **Chưa ràng buộc "sau khi tổng hợp xong":** Generate dùng được ngay khi Synthesis đã start (xem mục 3).
- **Không lưu graph A3 đã chỉnh:** chỉ validate. Lưu sẽ ảnh hưởng content hash và manifest của A10, cần quyết định sản phẩm.
- **A3 chế độ AI** chưa được chạy thật, chỉ có test BE.
- **Giao diện điện thoại** chưa được kiểm tra.
- Một project có nhiều review process sẽ thấy cùng một bộ artifact ở mỗi process, vì dữ liệu gắn với project.
