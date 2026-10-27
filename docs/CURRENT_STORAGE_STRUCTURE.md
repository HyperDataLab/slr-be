# Cấu trúc lưu trữ hiện tại của hệ thống SLR

> Tài liệu mô tả cấu trúc thể hiện trong source code của slr-be và slr-fe. Đây là mô hình code hỗ trợ; cấu hình production và dữ liệu thực tế trên Firebase/Cloudinary cần kiểm tra riêng.

> **Cập nhật 2026-10-26:** Research Repository V2 đã được áp dụng cho dữ liệu trong Firestore emulator và Cloudinary đang cấu hình. 42 project-paper thuộc 71 Work toàn kho; 81 artifact READY đã chuyển sang hierarchy compact `repository/j/.../v/.../d/.../f/.../s/.../t/.../w/...`. 24 metadata snapshot bị thiếu ở nguồn được tạo lại từ canonical Work metadata; artifact nguồn được đánh dấu FAILED và liên kết lineage. File legacy vẫn được giữ. Phần dưới mô tả đầy đủ cấu trúc Firestore cũ và mới; xem [RESEARCH_REPOSITORY_V2.md](./RESEARCH_REPOSITORY_V2.md) về schema, cách migration và kết quả kiểm chứng.

## Tóm tắt

- Firestore là kho dữ liệu chính cho users, projects, papers, workflow review và trạng thái xử lý.
- Code hiện có Canonical Work Repository: metadata và Artifact Registry thuộc `researchWorks/{workId}`; project Paper giữ `workId`, artifact IDs và workflow riêng.
- PDF/Markdown mới được ghi vào Cloudinary dưới Work repository, phân nhánh journal → volume → OpenAlex Domain → Field → Subfield → primary Topic. Taxonomy phụ lưu metadata.
- Firebase Storage config/helper/rules còn trong repo, nhưng paper asset flow hiện gọi Cloudinary.
- Các upload direct đi qua `repository/staging`; finalize kiểm tra asset rồi ghi bản permanent vào Work path. Đường đọc legacy project assets vẫn được giữ.
- Bibliography inline được điều khiển bằng PAPER_BIBLIOGRAPHY_INLINE. Mặc định trong cấu hình mẫu là false; cờ production không thể suy ra từ source code.

## 1. Các kho dữ liệu

| Kho | Dữ liệu |
|---|---|
| Firebase Firestore | User, project, paper records, search sources, import batches, review decisions, extraction, processing jobs và synthesis runs |
| Cloudinary | PDF gốc, Markdown metadata, Markdown full text do GROBID tạo |
| Browser frontend | Redux Persist giữ một số state auth/UI/project; TanStack Query cache dữ liệu server. Không phải nguồn dữ liệu chính |
| Firebase Storage | Helper và rules còn tồn tại; paper asset service hiện tại không dùng chúng để lưu PDF/Markdown |

## 2. Firestore hiện tại

    users/{userId}

    projects/{projectId}
    ├── members/{userId}
    ├── protocol/{documentId}
    ├── searchSources/{sourceId}
    ├── importBatches/{batchId}
    ├── papers/{paperId}
    │   ├── screeningDecisions/{reviewerId_stage}
    │   ├── qualityAssessments/{reviewerId}
    │   ├── extractionRecords/{reviewerId}
    │   ├── extractionRecords/consensus
    │   ├── extractionCommentThreads/{threadId}
    │   └── extractionAuditLogs/{auditId}
    ├── reviewProcessPapers/{paperId}
    ├── extractionAssignments/{paperId}
    ├── picocWizardConsents/{consentId}
    ├── picocWizardRecommendations/{recommendationId}
    └── slrArtifactRuns/{runId}
        └── payloads/{payloadKey}/chunks/{chunkIndex}

    pdfProcessingJobs/{jobId}                # root collection
    picocSuggestionLibrary/{suggestionId}    # shared PICOC suggestion library

Các module khác có thêm collection/subcollection cho deduplication, templates, PRISMA, audit và workflow. Sơ đồ trên tập trung vào paper và dữ liệu liên quan.

### Paper document

Đường dẫn chính: projects/{projectId}/papers/{paperId}.

Document lưu:

- Workflow/provenance: id, projectId, status, duplicate/conflict fields, sourceId, importBatchId và timestamps.
- PDF: pdf.storagePath, pdf.url, pdf.fileName, kích thước, uploadedAt, processingStatus/error và summary full text.
- Companion metadata: metadataFile.publicId/url/fileName.
- Trường tương thích: pdfUrl và pdfFileName còn được giữ song song với một số trường trong pdf.

Bibliography gồm title, abstract, authors, DOI, normalized DOI, year, journal và source. Khi PAPER_BIBLIOGRAPHY_INLINE=false, các write path bỏ những trường này khỏi Firestore và lưu chúng trong Markdown companion. Khi bật, các trường được ghi inline; Markdown vẫn được tạo. hydratePaper đọc theo cờ và record hiện có, nên Firestore documents có thể khác hình dạng giữa môi trường hoặc thời điểm ghi.

### Dữ liệu review

- Screening decisions nằm dưới từng paper, theo reviewer/stage.
- Quality assessments nằm dưới từng paper, theo reviewer.
- Extraction records nằm dưới từng paper; reviewer records và consensus tách riêng.
- Extraction assignment nằm ở cấp project: extractionAssignments/{paperId}.
- Audit và comment threads có subcollection riêng dưới paper.

### Import và nguồn

searchSources và importBatches thuộc project. Paper liên kết qua source, sourceId và importBatchId. Chưa có global source record gắn với canonical Work; provenance nhập được tổ chức theo project/paper/batch.

### PDF processing và synthesis

- pdfProcessingJobs là queue Firestore cho PDF/GROBID. Job gắn với project và paper; đây chưa phải ingestion queue chung cho mọi loại file.
- Synthesis A1–A10 lưu thành run tại projects/{projectId}/slrArtifactRuns/{runId}; payload có thể chia thành Firestore chunks. Đây là output tổng hợp của project, không phải file-artifact registry của một Work.

## 3. Cloudinary hiện tại

Root folder cấu hình là CLOUDINARY_PAPER_ROOT, mặc định slr-system/projects. Paper asset folder được tạo theo dạng:

    slr-system/projects/{projectId}/papers/
    ├── [projectId][slug][UTC timestamp].pdf
    ├── [projectId][slug][UTC timestamp].md
    └── [projectId][slug][UTC timestamp]__fulltext_{claimToken}.md

- PDF được upload dạng raw; public ID được ghi vào pdf.storagePath. Đây là Cloudinary public ID, không phải Firebase Storage path.
- Markdown ban đầu có JSON bibliography schema slr-paper-metadata-v1 và phần trình bày đọc được.
- Sau GROBID, worker tạo Markdown asset mới chứa full text/sections/references và cập nhật metadataFile trên paper. Claim token giúp job cũ không ghi đè asset mới.
- Tên asset dựa trên project, slug và thời gian; không dựa trên workId.

Hiện chưa có layout repository/works/{workId}/source|metadata|parsed|structured, cũng chưa có manifest artifact mỗi file với kind, storageKey, checksum và version. PDF và Markdown là các asset riêng trong cùng project folder.

## 4. Topic và taxonomy

PICOC Wizard gọi OpenAlex để tạo topic suggestions. Firestore có consent và PICOC recommendation data, nhưng chưa thấy taxonomy master theo researchTaxonomy/domains/fields/subfields/topics hoặc primaryTopic/topicIds gắn vào một researchWorks record. Topic suggestions không phải taxonomy canonical của paper.

## 5. Đối chiếu với mô hình Work / Artifact được đề xuất

| Thành phần đề xuất | Hiện trạng |
|---|---|
| researchWorks/{workId} và canonical metadata | Chưa có; paper vẫn thuộc trực tiếp project |
| identifiers, primaryTopic, topicIds trên Work | Chưa có aggregate Work |
| artifacts/{artifactId} có kind/key/checksum/version | Chưa có registry file-artifact theo Work |
| sourceRecords/{sourceRecordId} | Chưa có; đang dùng project search sources/import batches và provenance trên paper |
| projects/{projectId}/papers/{paperId}.workId | Chưa thấy trong Paper type hoặc create/import paths |
| Project-scoped screening/QA/extraction | Đã có |
| Generic ingestionJobs | Chưa có; hiện có PDF processing jobs |
| Firestore research taxonomy hierarchy | Chưa thấy |
| Cloudinary repository/works/{workId}/... | Chưa có; paper assets vẫn project-scoped |

Backend design note ghi phương án researchWorks/{workId} chưa được chọn ở phase hiện tại. Hướng đang có là giữ paper path theo project và hỗ trợ tùy chọn bibliography inline. Source repo không xác nhận migration/backfill dữ liệu thật đã chạy trên production.

## 6. Code liên quan

- slr-be/src/modules/papers/papers.types.ts — Paper/PDF model.
- slr-be/src/modules/papers/paper-assets.ts — bibliography inline flag, Markdown metadata và Cloudinary assets.
- slr-be/src/modules/papers/paper-storage-paths.ts — root/project Cloudinary folder.
- slr-be/src/modules/papers/papers.service.ts — create/import/list/delete paper.
- slr-be/src/modules/pdf-processing/pdf-processing.service.ts — Firestore PDF job queue.
- slr-be/src/modules/pdf-processing/pdf-processing.worker.ts — GROBID và Markdown output.
- slr-be/src/modules/picoc-wizard/openalex-taxonomy.service.ts — OpenAlex suggestions và consent persistence.
- slr-be/src/modules/slr-artifacts/slr-artifacts.service.ts — project synthesis runs.
- slr-be/docs/PAPER_STORAGE_DESIGN.md — quyết định paper storage và bibliography inline rollout.

## Giới hạn kiểm tra

Đối chiếu này dựa trên source code, config mẫu và tài liệu trong workspace. Chưa đọc dữ liệu thực tế từ Firestore/Cloudinary hoặc cấu hình production; do đó không kết luận paper cụ thể nào đã backfill hay production đang bật PAPER_BIBLIOGRAPHY_INLINE.

## 7. Trạng thái kiến trúc sau thay đổi Work Repository

Phần 2–5 ở trên ghi lại cấu trúc project-first legacy để làm căn cứ tương thích. Kiến trúc code hiện tại có thêm:

```text
researchWorks/{workId}
├── canonicalMetadata { journal, journalIssn, volume, issue, ... }
├── classification { primaryTopicId, topicIds, domainIds, fieldIds, subfieldIds }
├── storageLocation                       # placement snapshot, không đổi khi metadata đổi
└── artifacts/{artifactId}                # checksum, version, Cloudinary public_id/type, ACL

projects/{projectId}/papers/{paperId}
└── workId + project-specific screening/QA/extraction/review state
```

Permanent Cloudinary address có dạng:

```text
slr-system/repository/journals/{journalKey}/volumes/{volumeKey}/domains/{domainId}/fields/{fieldId}/subfields/{subfieldId}/topics/{primaryTopicId}/works/{workId}/{originals|metadata|processing|structured}/...
```

Một artifact chỉ có một địa chỉ vật lý. Topic phụ ở Firestore, không nhân bản PDF. Journal không có ISSN dùng tên chuẩn hóa cộng fingerprint; trường chưa có dùng `unclassified`. `workId` và `artifactId` vẫn là danh tính ổn định; path phân loại là placement đã chụp lúc tạo Work. Nếu phân loại đổi, file không tự di chuyển.

Work và artifact mới mặc định `SYSTEM_WIDE` trong cùng một SLR instance theo lựa chọn dùng chung của dự án. Routes vẫn qua SLR authentication/project authorization; asset Cloudinary dùng `authenticated` và signed URL ngắn hạn. Artifact `RESTRICTED` tiếp tục giữ giới hạn riêng.

Các file legacy không được move hoặc xóa tự động. Migration script backfill Work/registry nhưng chưa copy legacy bytes sang folder taxonomy. Không có thao tác reset Firestore/Cloudinary được chạy trong thay đổi này.
