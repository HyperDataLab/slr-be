# Thiết kế lưu trữ paper: Firestore + Cloudinary

> **Superseded 2026-10-26:** Phần quyết định Phase 2 bên dưới là lịch sử của mô hình project-first. Research Repository V2 đã được chọn và bắt đầu triển khai theo trạng thái expand/dual-read; thiết kế và trạng thái hiện tại nằm trong [RESEARCH_REPOSITORY_V2.md](./RESEARCH_REPOSITORY_V2.md). Không dùng các dòng cũ “researchWorks không được chọn” làm quyết định hiện hành.

Trạng thái: **Phase 1 đã triển khai (sau cờ, mặc định tắt)**. Phase 2 chỉ là đề xuất. Chưa commit, chưa migrate dữ liệu thật.

## 1. Hiện trạng (đã xác nhận từ code, nhánh `refactor/store-data` = `dev`)

```
projects/{pid}/papers/{paperId}        id tự sinh (+ field `id` trùng, collectionGroup lookup cần)
  workflow: status, isDuplicate, duplicateOfPaperId, isConflict, sourceId, importBatchId, ...
  file ptr: metadataFile{publicId,url,fileName}, pdfUrl, pdfFileName, pdf{storagePath,url,...,processingStatus,fullText(tóm tắt)}
  (KHÔNG có) title, abstract, authors, doi, year, journal, source, normalizedTitle/Doi  -> chỉ ở Markdown Cloudinary
  subcollections: screeningDecisions, aiAnalysis, qualityAssessments, extractionRecords, candidates, agentExtraction*
projects/{pid}/reviewProcessPapers/{paperId}  (cùng id), duplicatePairs, importBatches, searchSources
pdfProcessingJobs/{pid}__{paperId}            (claimToken + leaseUntil + pdfPublicId chống worker cũ ghi đè)

Cloudinary (raw, public, overwrite:false)
  slr-system/projects/{pid}/papers/[pid][slug][UTCts].pdf   PDF gốc
  slr-system/projects/{pid}/papers/[pid][slug][UTCts].md    Markdown metadata (slr-paper-metadata-v1)
  ...[UTCts]__fulltext_{claimToken}.md                      Markdown + full text do worker GROBID tạo (bất biến)
```

Vấn đề đã xác nhận:

| # | Vấn đề | Bằng chứng |
|---|---|---|
| 1 | Metadata thư mục không truy vấn được trong Firestore; mọi list/dedup/thống kê quét toàn bộ + 1 HTTP fetch/paper (cache trong process, 1000 mục/10 phút) | `hydratePapers` ở papers, paper-statistics, paper-import, deduplication, study-selection, synthesis… |
| 2 | Không thể tra DOI trùng bằng index (`normalizedDoi` chỉ ở Markdown) | `paperRecord()` xoá toàn bộ field |
| 3 | Fetch Markdown lỗi → title rơi về tên file / "Metadata unavailable" | `hydratePaper` |
| 4 | Comment ở `hydratePaper` nói "lưu inline", code thì xoá inline | `paper-assets.ts` (đã sửa comment) |
| 5 | Con trỏ PDF lặp: `pdfUrl`/`pdfFileName` vs `pdf.url`/`pdf.fileName`; tên cũ `storagePath` chứa Cloudinary public_id | `papers.types.ts` |
| 6 | Tiền tố `slr-system/projects/{pid}/papers` hard-code ở ≥9 nơi | đã gom (mục 3) |
| 7 | `FIRESTORE_DATA_MODEL.md` cũ (liệt kê title/abstract là field Firestore, `PROCESSED`) | so với code |

Chưa xác nhận (cần kiểm trước phase 2): asset `.md` cũ có luôn bị dọn sau mỗi lần sửa không; writer của root `candidate_papers`.

## 2. Phương án chọn và lý do (so với `researchWorks/{workId}`)

`researchWorks/{workId}` + `projects/{pid}/papers/{id}` (link) **không được chọn** ở phase này:
- Mọi consumer khoá theo `projects/{pid}/papers/{id}`; `reviewProcessPapers` dùng cùng id; `findPaperById` là collectionGroup trên field `id`; screening/QA/extraction/PRISMA/synthesis/agent đều trỏ vào id này. Tách work sẽ chạm ~30 file và mọi bản ghi workflow.
- Lợi ích chính (dùng chung giữa project) chưa có yêu cầu nghiệp vụ; dedup hiện nằm trong phạm vi 1 project.
- Có thể thêm sau mà không đập bỏ: thêm `workId` vào paper doc (nullable) khi cần.

**Chọn:** giữ `projects/{pid}/papers/{id}` và đổi **nguồn dữ liệu gốc của metadata thư mục từ Markdown sang Firestore (inline)**. Markdown trở thành bản dẫn xuất (export/full-text, GROBID đọc/ghi), không còn là nơi duy nhất.

Quy tắc nguồn dữ liệu (khi bật cờ):

| Dữ liệu | Nguồn gốc | Ghi chú |
|---|---|---|
| title, abstract, authors, doi, year, journal, source, normalizedTitle, normalizedDoi | Firestore (inline) | Markdown là bản sao |
| full text, References, Back Matter | Cloudinary `.md` (`pdf.fullText` chỉ là tóm tắt) | không đưa vào Firestore (giới hạn 1MB doc) |
| PDF | Cloudinary `.pdf` | `pdf.storagePath` = public_id |

## 3. Đã triển khai (phase 1, additive, có rollback)

Cờ môi trường `PAPER_BIBLIOGRAPHY_INLINE` (mặc định `false` = hành vi cũ, byte-identical).

| Thay đổi | File |
|---|---|
| Cờ | `src/config/env.ts`, `.env.example` |
| `paperRecord()` giữ inline khi bật; `bibliographyPatch()` thay 3 khối `FieldValue.delete()` | `papers/paper-assets.ts`, `papers/papers.service.ts` |
| `hydratePaper`: bật cờ → ưu tiên inline; **tắt cờ + có `metadataFile` → đọc Markdown** (rollback không lộ dữ liệu inline cũ) | `papers/paper-assets.ts` |
| Worker GROBID ghi bibliography inline **trong transaction có rào `claimToken` + `pdf.storagePath`**, fill-only trên giá trị hiện tại của doc (sửa tay trong lúc xử lý vẫn thắng), chỉ với doc đã có inline | `pdf-processing/pdf-processing.worker.ts` |
| Gom đường dẫn Cloudinary, output giống hệt literal cũ | `papers/paper-storage-paths.ts` (+9 call site) |
| Script backfill (dry-run mặc định, chỉ `update` thêm field, không xoá, không động Cloudinary, bỏ qua doc đã inline, transaction chống race) | `scripts/backfill-paper-bibliography.ts`, `npm run backfill:paper-bibliography` |

**Cố ý KHÔNG đổi:** tên/path asset Cloudinary hiện có và asset mới (public_id được ký trước khi có `paperId`, `verifyPaperPdfAsset` so khớp chính xác); cấu hình/quyền truy cập Cloudinary; không chuyển consumer sang query Firestore.

Ví dụ doc (cờ bật):
```json
projects/P1/papers/abc123
{ "id":"abc123","projectId":"P1","status":"IMPORTED","isDuplicate":false,
  "title":"Automating SLR…","normalizedTitle":"automating slr…","abstract":"…",
  "authors":[{"name":"Alice B Nguyen"}],"doi":"10.1234/jes.2023.001","normalizedDoi":"10.1234/jes.2023.001",
  "year":2023,"journal":"J. Example","source":"PDF",
  "metadataFile":{"publicId":"slr-system/projects/P1/papers/[P1][x][2026…]__fulltext_<claim>.md","url":"…","fileName":"…md"},
  "pdf":{"storagePath":"slr-system/projects/P1/papers/[P1][x][2026…].pdf","processingStatus":"COMPLETED", "…":"…"} }
```

## 4. Phase 2: kết luận sau khi rà lại

| Hạng mục | Quyết định | Lý do |
|---|---|---|
| Chuyển consumer sang query Firestore (dedup DOI, import match, Paper Pool) | **Không làm** | Firestore không query được "thiếu field" nên không có cách lai an toàn với doc chưa backfill; lợi ích chính (hết fetch Cloudinary cho mỗi paper) đã đạt nhờ inline. Index đơn trường `normalizedDoi`/`normalizedTitle` Firestore tự tạo, không cần khai báo thêm. Nếu sau này cần: backfill đủ rồi `npm run backfill:paper-bibliography -- --verify` phải exit 0 mới được chuyển |
| Cổng kiểm chứng backfill | **Đã làm** | `--verify` (chỉ đọc) liệt kê doc còn thiếu inline, exit khác 0 nếu còn |
| Gộp `pdfUrl`/`pdfFileName` vào `pdf.*` | **Không làm** | Nhiều consumer đọc con trỏ cũ; gộp = đổi schema không có lợi ích tương xứng. Giữ như bản sao tương thích |
| Registry `artifacts` | **Không làm** | Bản sao thứ 4 của con trỏ, chưa consumer đọc |
| Đổi tên/path Cloudinary | **Không làm** | public_id được ký trước khi có `paperId`; `verifyPaperPdfAsset` so khớp chính xác; asset cũ phải còn nguyên |
| Dọn asset `.md` mồ côi | **Đã rà, không cần** | Mọi luồng thay PDF/Markdown (`uploadPaperPdf`, `attachDirectPdfAsset`, `finalizeDirectPaperPdfUpload`, worker) đều `removePaperAsset(previous.metadataFile)` sau khi ghi Firestore thành công; lỗi ghi thì xoá asset mới. Chỉ sót khi chính lệnh xoá Cloudinary lỗi (chỉ log cảnh báo) |
| `FIRESTORE_DATA_MODEL.md` | **Đã cập nhật** | |
| `migrate-paper-assets.ts` | **Đã sửa** | dùng `bibliographyPatch`, không còn xoá inline khi bật cờ |

Kiểm chứng trên emulator (chỉ đọc): `--verify` thấy 6 paper thiếu inline; dry-run đọc được cả 6 Markdown trên Cloudinary và báo sẽ ghi đủ 9 field, 0 lỗi. Chưa chạy `--apply` (cần bạn sao lưu `.firebase-emulator-data` và xác nhận).

## 5. Tác động và tương thích

| Thành phần | Tác động | Rủi ro / tương thích |
|---|---|---|
| Firestore paper doc | Thêm 9 field inline khi bật cờ | Field thêm không phá consumer; `hydratePaper` đã ưu tiên inline sẵn |
| Cloudinary | Không đổi | Asset/pointer hiện có nguyên vẹn |
| Worker GROBID | Thêm ghi inline trong cùng transaction fenced | Cơ chế chống worker cũ giữ nguyên (test hiện có vẫn pass) |
| `migrate-paper-assets.ts` (cũ) | Dùng `bibliographyPatch` | Theo cờ: bật thì giữ inline, tắt thì xoá như cũ |
| Consumer dùng `hydratePaper*` | Không đổi | Hết fetch Cloudinary cho doc inline (nhanh hơn) |

## 6. Rollback

1. Đặt `PAPER_BIBLIOGRAPHY_INLINE=false`, restart BE. `hydratePaper` quay về đọc Markdown cho doc có `metadataFile`; ghi mới lại xoá inline như cũ. Field inline còn sót trên doc cũ vô hại (bị bỏ qua).
2. Nếu cần dọn: script xoá field inline chỉ dành cho doc có `metadataFile` (chưa viết, vì không cần để rollback).
3. Trước `--apply` backfill: sao lưu `.firebase-emulator-data` (emulator) hoặc export Firestore (môi trường thật). Backfill chỉ thêm field nên có thể bỏ lại bằng bước 1.
4. Code: `git checkout`/revert các file ở mục 3 (chưa commit).

## 7. Cách test

Xem phần "Cách test" trong báo cáo triển khai / mục dưới:

1. `npm run typecheck`
2. `npm test` (cờ tắt) rồi `PAPER_BIBLIOGRAPHY_INLINE=true npm test` (PowerShell: `$env:PAPER_BIBLIOGRAPHY_INLINE='true'; npm test`). Cả hai phải xanh. Test cần emulator ở `localhost:18080` (Docker `slr-firebase-emulator` đang chạy là đủ; **không** chạy `npm run emulators` cùng lúc vì trùng port).
3. Test mới: `tests/paper-bibliography-inline.test.ts` (path giống hệt cũ, cờ bật/tắt, rollback), 3 ca worker trong `tests/pdf-processing.worker.test.ts`.
4. Thủ công (emulator): bật cờ → import PDF → chờ worker `COMPLETED` → title đổi từ tên file sang title GROBID, doc Firestore có `title/authors/...` → tắt cờ, restart → đọc paper vẫn ra title từ Markdown.
5. Backfill (emulator): sao lưu `.firebase-emulator-data` → `npm run backfill:paper-bibliography` (dry-run, xem báo cáo từng doc) → thêm `-- --apply` → chạy lại phải ra `alreadyInline = tổng`, `written = 0`.
