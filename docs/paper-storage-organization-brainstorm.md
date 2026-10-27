# Cấu trúc tổ chức và lưu trữ bài báo trong SLR

> Tài liệu scout hiện trạng để brainstorm. Phần “Đang có” được đối chiếu với code tại workspace ngày 2026-10-26. Các câu hỏi/ý tưởng bên dưới chưa phải quyết định thiết kế.

## Tóm tắt nhanh

- Mỗi bài báo thuộc một project, với document Firestore tại `/projects/{projectId}/papers/{paperId}`.
- PDF và Markdown (bibliography/full text) là Cloudinary raw assets, được xếp dưới `slr-system/projects/{projectId}/papers/`.
- Firestore giữ workflow, provenance và các pointer đến file. Metadata inline có feature flag `PAPER_BIBLIOGRAPHY_INLINE`; khi tắt, bibliography chỉ có trong Markdown Cloudinary. Ví dụ cấu hình hiện đặt cờ này là `false`.
- Screening, QA và extraction đặt dưới subcollection của paper; assignment extraction ở cấp project.
- Paper Pool lọc collection papers hiện hữu. Import batch/source là quan hệ dữ liệu, không phải folder vật lý riêng.

## 1. Sơ đồ hiện tại

```text
Firebase / Firestore
└── projects/{projectId}
    ├── searchSources/{sourceId}
    ├── importBatches/{batchId}
    ├── papers/{paperId}                         # workflow + asset pointers
    │   ├── screeningDecisions/{reviewer_stage}
    │   ├── qualityAssessments/{reviewerId}
    │   ├── extractionRecords/{reviewerId}
    │   ├── extractionRecords/consensus
    │   └── ...                                   # audit, comments, AI artifacts
    └── extractionAssignments/{paperId}

Cloudinary (resource_type: raw)
└── slr-system/projects/{projectId}/papers/
    ├── [project][ten-file][timestamp].pdf
    ├── [project][ten-file][timestamp].md          # bibliography ban đầu
    └── [project][ten-file][timestamp]__fulltext_{claim}.md
```

Basename gồm project id, tên file/tiêu đề đã slug hóa và timestamp UTC. PDF và Markdown ban đầu dùng chung basename. GROBID worker tạo Markdown full-text mới với claim token, cập nhật pointer nếu job còn hợp lệ, rồi dọn asset metadata cũ. (Code: `slr-be/src/modules/papers/paper-assets.ts`, `slr-be/src/modules/pdf-processing/pdf-processing.worker.ts`.)

## 2. Paper record và metadata

Kiểu Paper có bibliographic metadata (title, abstract, authors, DOI, year, journal), provenance (`source`, `sourceId`, `importBatchId`), workflow (`status`, duplicate/conflict/exclusion fields), PDF metadata, pointer `metadataFile`, và timestamps. Xem `slr-be/src/modules/papers/papers.types.ts`.

Các write path dùng `paperRecord` để quyết định có ghi bibliography inline theo feature flag hay không. Mặc định được nêu trong `.env.example` là tắt; khi tắt, metadata được serialize thành Markdown có JSON block đầu trang theo schema `slr-paper-metadata-v1`, sau đó là nội dung người đọc được. Khi đọc, `hydratePaper` ưu tiên inline khi flag bật; nếu tắt thì có thể hydrate từ companion Markdown. Legacy records không có asset vẫn có fallback. Vì flag có thể khác giữa môi trường, hình dạng document thực tế có thể pha trộn.

Khi có PDF, `pdf.storagePath` là Cloudinary `public_id` (không phải Firebase Storage path); object PDF chứa fileName, size, uploadedAt, processingStatus, processingError và fullText summary. `pdfUrl`/asset URL là URL phân phối. Upload trực tiếp được backend xác thực dựa trên public id đã ký; server tính URL thay vì tin URL gửi từ client.

## 3. Asset và xử lý full text

### PDF và metadata

- Metadata import từ connector/file/manual có thể tạo Markdown metadata không kèm PDF.
- PDF import tạo paper record, Markdown companion và PDF asset; title từ tên file có thể tạm thời cho đến khi GROBID trích xuất header.
- Import PDF hỗ trợ upload qua server hoặc direct upload Cloudinary rồi finalize. Batch PDF giới hạn 10 file trong import service.
- README có Firebase Storage rules/config, nhưng paper asset code hiện gọi Cloudinary. Không thấy các rule Firebase đó tham gia luồng file bài báo chính hiện tại.

### Markdown sau GROBID

Markdown có JSON metadata, abstract, full text chia sections, figures/tables, back matter và references. Nếu body không trích xuất được, kết quả có thể là `PARTIAL`. Firestore lưu summary/status (COMPLETED/PARTIAL, provider, counts); phần văn bản đầy đủ nằm trong asset Markdown. Xem `paper-markdown.ts` và `pdf-processing.worker.ts`.

## 4. Import và Paper Pool

- `searchSources/{sourceId}`: nguồn tìm kiếm thuộc project.
- `importBatches/{batchId}`: lần/lô nhập, có source/file type, counts, timestamps; một số batch lưu execution id và danh sách paper ids.
- Paper giữ `source`, tùy chọn `sourceId` và `importBatchId`.
- Paper Pool lấy documents từ `projects/{projectId}/papers`, lọc theo text/keyword/year/source/batch/DOI/full-text/unused và phân trang.
- Không có folder file theo source/batch trong storage path; đó là metadata relation.
- Status trong type: `IMPORTED`, `DUPLICATE`, `SCREENING_TITLE_ABSTRACT`, `SCREENING_FULL_TEXT`, `INCLUDED`, `EXCLUDED`. Screening lưu vote theo reviewer/stage, rồi cập nhật status tổng hợp trên paper.

## 5. Dữ liệu review gắn với paper

| Dữ liệu | Vị trí hiện tại | Vai trò |
|---|---|---|
| Screening decision | `papers/{paperId}/screeningDecisions/{reviewer_stage}` | Vote từng reviewer/stage |
| Quality assessment | `papers/{paperId}/qualityAssessments/{reviewerId}` | Đánh giá theo reviewer |
| Extraction record | `papers/{paperId}/extractionRecords/{reviewerId}` | Bản trích xuất riêng mỗi reviewer |
| Consensus | `papers/{paperId}/extractionRecords/consensus` | Bản hợp nhất/final của leader |
| Extraction assignment | `extractionAssignments/{paperId}` | Hai reviewer, template và version |
| Audit/comments/AI | Một số subcollection dưới paper | Lịch sử hoặc artifacts liên quan paper |

Phân nhóm bài báo chủ yếu dùng project scope, status/fields và quan hệ import; không tách thành folder/collection riêng cho mỗi pha. `docs/FIRESTORE_DATA_MODEL.md` và `docs/DOMAIN_MODEL.md` là tham khảo khái niệm, cần đối chiếu code: model docs có thể cũ hơn phần Cloudinary Markdown hiện hành.

## 6. Đối chiếu với sơ đồ Work / Artifact đề xuất

**Kết luận: chưa tái cấu trúc theo sơ đồ đó.** Phần paper đang dùng một mô hình khác; backend design note ghi rõ phương án `researchWorks/{workId}` chưa được chọn ở phase hiện tại.

| Thành phần trong sơ đồ đề xuất | Hiện trạng trong code |
|---|---|
| `researchWorks/{workId}` canonical work | Chưa thấy collection/model/writer. Paper tiếp tục nằm dưới project. |
| `canonicalMetadata`, `identifiers`, `primaryTopic`, `topicIds` trên Work | Chưa có aggregate Work để lưu các trường này. Paper có DOI/normalized DOI ở metadata; OpenAlex classification hiện trả suggestions, không phải canonical topic registry gắn với Work. |
| `researchWorks/{workId}/artifacts` với kind, storageKey, checksum, version | Chưa thấy artifact registry cho file nguồn/metadata/parsed/structured. `pdf.processingStatus` và metadata file pointer không phải manifest artifact theo schema này. |
| `researchWorks/{workId}/sourceRecords` | Chưa thấy source-record collection. Provenance hiện ở `Paper.source/sourceId/importBatchId`, `searchSources` và `importBatches` trong project. |
| `projects/{projectId}/papers/{paperId}.workId` | Paper vẫn project-scoped; chưa thấy `workId` trong Paper type hoặc create/import path. |
| Project papers + screening/QA/extraction subcollections | Đã có theo hướng này; workflow decisions/records nằm dưới paper. |
| Root `ingestionJobs/{jobId}` | Chưa có generic ingestion job. Có `pdfProcessingJobs/{projectId}__{paperId}` riêng cho xử lý PDF/GROBID. |
| `researchTaxonomy/domains/fields/subfields/topics` | Chưa thấy Firestore taxonomy master theo cấu trúc này. PICOC Wizard có OpenAlex suggestions, consent và PICOC recommendation logs/library; đây không phải taxonomy phân cấp canonical gắn với Work. |
| File tree `repository/works/{workId}/source|metadata|parsed|structured` | Chưa có. Cloudinary vẫn dùng `slr-system/projects/{projectId}/papers/` cho PDF và Markdown metadata/full text. |
| Legacy assets `projects/{projectId}/papers` | Đây vẫn là cấu trúc Cloudinary hiện hành cho paper assets. |

Lưu ý tên dễ nhầm: hệ thống có module **SLR synthesis artifacts A1–A10**, lưu các run dưới `projects/{projectId}/slrArtifactRuns/{runId}` với payload Firestore con. Đây là kết quả tổng hợp của project, không phải file-artifact registry cho PDF/TEI/Markdown của một research work.

Backend có rollout riêng cho bibliography inline qua `PAPER_BIBLIOGRAPHY_INLINE`. Đây chỉ là thay đổi vị trí nguồn dữ liệu metadata giữa Firestore và Markdown, không phải chuyển sang global Work/Artifact model. Design note nói backfill script tồn tại nhưng lần ghi dữ liệu thật chưa được áp dụng; cờ runtime của production không xác định được chỉ từ source repo. Firebase Storage helper/rules còn tồn tại nhưng paper asset flow chính dùng Cloudinary raw assets.

## 7. Câu hỏi cho buổi brainstorm

1. **Bibliography là nguồn sự thật ở đâu?** Giữ Markdown làm nguồn chính hay đưa title/DOI/authors/abstract vào database để index/filter/sort?
2. **Paper có dùng chung giữa project?** Hiện tại mọi paper và asset đều project-scoped. Có cần canonical work toàn hệ thống (DOI/fingerprint) với membership/review state riêng từng project?
3. **Import provenance cần sâu đến đâu?** Có cần SearchRun/ImportBatch chuẩn hóa, giữ raw RIS/BibTeX/CSV, lỗi từng dòng, mapping input record → paper?
4. **Duplicate/canonicalization:** Khi merge duplicate, giữ metadata/file từng nguồn, chọn primary ra sao, lưu lineage ở đâu?
5. **Version và lịch sử file:** Khi PDF đổi hoặc GROBID chạy lại, giữ artifact cũ hay chỉ current pointer? Cần checksum, version, source artifact, retention thế nào?
6. **Tách artifacts:** Full text, TEI, references, figures/tables, chunks/embeddings, extraction evidence có cần entities và schema/version riêng không?
7. **Quyền truy cập:** Có cần private/signed delivery thay URL lưu trên record, expiration, audit download hay role-level controls?
8. **Lifecycle/chi phí:** Giữ/xóa PDF gốc, Markdown, intermediate artifacts khi xóa paper/project; export và retention policy?
9. **Consistency:** Làm sao hạn chế pointer hỏng hoặc asset mồ côi khi upload/finalize/job/delete lỗi giữa chừng?
10. **Quy mô tìm kiếm:** Paper Pool đọc Firestore collection của project; khi số lượng tăng có cần search index riêng?

## 8. Các trục mô hình để phác thảo

Đây là lựa chọn để thảo luận, không phải khuyến nghị đã chốt:

- **Project-first:** mỗi project sở hữu paper docs, assets và quyền truy cập riêng (mô hình hiện tại).
- **Canonical paper-first:** global work identity; project liên kết work với protocol, screening và review data riêng.
- **Import-first:** SearchRun/ImportBatch giữ raw source, normalized records, lỗi và provenance đến paper.
- **Artifact-first:** mỗi file/derivative là artifact có kind, version, checksum, status, sourceArtifactId và timestamps.
- **Workflow-first:** tiếp tục một paper aggregate + subcollections, hoặc lưu event/snapshot cho từng pha để truy nguyên lịch sử.

## 9. Code để kiểm tra sâu

- `slr-be/src/modules/papers/papers.types.ts` — Paper và PDF metadata.
- `slr-be/src/modules/papers/paper-assets.ts` — Cloudinary paths, basename, Markdown serialize/hydrate.
- `slr-be/src/modules/papers/papers.service.ts` — tạo/import/list/delete, Firestore records và batches.
- `slr-be/src/modules/paper-import/paper-import.service.ts` — PDF import, batch/direct upload.
- `slr-be/src/modules/pdf-processing/pdf-processing.worker.ts` — GROBID và full-text asset.
- `slr-be/src/modules/paper-pool/paper-pool.controller.ts` — filter sources/batches.
- `slr-be/src/modules/screening/screening.service.ts`, `slr-be/src/modules/data-extraction/extraction.service.ts` — record theo paper.
- `slr-be/docs/FIRESTORE_DATA_MODEL.md`, `slr-be/docs/DOMAIN_MODEL.md` — model tham khảo, không coi là source-of-truth nếu khác code.

## Mức độ chắc chắn

- Cloudinary/Firestore asset split và paper writes được xác nhận trong implementation, cùng các tests `paper-assets.test.ts` và `paper-cloud-storage.test.ts`.
- Firebase Storage config/rules còn trong repo; sự hiện diện của chúng không chứng minh paper flow dùng Firebase Storage.
- Workspace hiện không có Git metadata ở root nên không xác minh notes/code theo commit. Đã đọc index vault và overview/module note của slr-be; ghi chú được dùng làm chỉ mục, còn kết luận ở đây dựa trên code workspace.
