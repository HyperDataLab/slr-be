# Public Research Repository API

API cho hệ thống bên thứ ba tìm kiếm kho Work dùng chung và đọc metadata, artifact, cùng các lần phân tích AIF/Toulmin. Các route không đọc hoặc thay đổi dữ liệu review theo project; riêng tìm journal có thể cập nhật catalog metadata/cache dùng chung từ OpenAlex và Crossref.

Base path: `/api/public/v1/repository`

## Xác thực và quyền

Mọi request gửi header `X-API-Key`. Global Admin quản lý client tại **Admin → Repository API** (`/admin/repository-api`). Backend chỉ xác thực client đã lưu trong Firestore tại `repositoryApiClients/{clientId}` và lưu SHA-256 hash của key; key đầy đủ chỉ hiện một lần khi tạo hoặc rotate. Không còn cấu hình API client qua environment variable.

Các scope có thể gán trong Admin:

- `repository:read`: taxonomy, tìm Work, metadata và artifact manifest.
- `analysis:read`: analysis run manifest.
- `artifacts:download`: stream nội dung artifact. Download phân tích cần cả `analysis:read` và `artifacts:download`.

Tạo client mới và gán scopes/project trực tiếp trong trang Admin. Chọn **All projects** để gán `allowedProjectIds: ["*"]`; quyền này không mở tài liệu `RESTRICTED`, vốn cần project ID cụ thể. Để trống danh sách chỉ đọc được tài nguyên `SYSTEM_WIDE`.

Work và artifact có `SYSTEM_WIDE` được chia sẻ cho mọi client. Đặt `allowedProjectIds: ["*"]` để cấp quyền đọc mọi tài nguyên `PROJECT_SCOPED`. Wildcard không mở quyền với tài nguyên `RESTRICTED`; loại này cần project ID khớp rõ ràng. Để `allowedProjectIds: []` thì client chỉ đọc tài nguyên `SYSTEM_WIDE`. API không trả Cloudinary `public_id` hoặc URL Cloudinary; file được proxy qua API sau khi xác thực quyền. Response file dùng `Cache-Control: private, no-store`.

Giới hạn hiện tại là 120 request/phút theo client và IP, lưu trong bộ nhớ của từng backend process. HTTP 429 `RATE_LIMITED` có header `Retry-After` tính bằng giây; client nên đợi theo header hoặc dùng exponential backoff có jitter. Khi deploy nhiều instance nên thay bằng rate limit dùng chung (ví dụ Redis/API gateway).

## Tự quản lý API key

Người dùng đã đăng nhập bằng Firebase ID token có thể quản lý key riêng qua `/api/me/repository-api-keys`. Những route này dùng `Authorization: Bearer <Firebase ID token>`, không dùng `X-API-Key`:

| Method | Path | Chức năng |
|---|---|---|
| GET | `/api/me/repository-api-keys` | Liệt kê metadata các key của chính người dùng |
| POST | `/api/me/repository-api-keys` | Tạo key và trả `data.secret` đúng một lần |
| PATCH | `/api/me/repository-api-keys/:keyId` | Đổi tên hoặc scope đọc |
| POST | `/api/me/repository-api-keys/:keyId/rotate` | Vô hiệu key cũ và trả secret mới một lần |
| DELETE | `/api/me/repository-api-keys/:keyId` | Thu hồi key |

Key self-service giới hạn tối đa 10 key đang hoạt động, chỉ cấp scope đọc và tùy chọn `artifacts:download`; quyền ghi và project-scoped access chưa được hỗ trợ. Vì vậy các key này chỉ đọc được tài nguyên `SYSTEM_WIDE`. Mọi thao tác kiểm tra `ownerUid` phía server. List chỉ trả metadata, không gồm hash hoặc secret. Các thay đổi được ghi vào `repositoryApiKeyAudit` mà không lưu secret.

## Endpoints

| Method | Path | Scope | Mô tả |
|---|---|---|---|
| GET | `/taxonomy?level=domain\|field\|subfield\|topic&parentId=...&limit=50&cursor=...` | `repository:read` | Liệt kê taxonomy đã đồng bộ trong Firestore |
| GET | `/taxonomy/:level/:taxonId` | `repository:read` | Chi tiết node taxonomy |
| GET | `/taxonomy/:level/:taxonId/children?limit=50&cursor=...` | `repository:read` | Lấy cấp con trực tiếp |
| GET | `/journals?search=...&limit=25&cursor=...` | `repository:read` | Tìm journal từ OpenAlex, bổ sung metadata Crossref theo ISSN và lưu vào Firestore |
| GET | `/works?...` | `repository:read` | Tìm Work trong kho |
| GET | `/analysis-schemas` | `analysis:read` | Liệt kê schema analysis được hỗ trợ |
| GET | `/analysis-schemas/:schemaVersion` | `analysis:read` | JSON Schema theo version |
| GET | `/analysis-schemas/:schemaVersion/example` | `analysis:read` | JSON mẫu tổng hợp, không nhạy cảm |
| GET | `/artifact-schemas` | `repository:read` | Schema của artifact dẫn xuất (`structured-sections.v1`) |
| GET | `/artifact-schemas/:schemaVersion` | `repository:read` | JSON Schema theo version |
| GET | `/artifact-schemas/:schemaVersion/example` | `repository:read` | Ví dụ kèm Markdown để kiểm offset |
| GET | `/works/:workId` | `repository:read` | Metadata canonical, phân loại, availability và links |
| GET | `/works/:workId/metadata?format=json\|ris\|bibtex` | `repository:read` | Export bibliography |
| GET | `/works/:workId/artifacts?kind=SOURCE_PDF&limit=50` | `repository:read` | Liệt kê artifact READY được phép đọc |
| GET | `/works/:workId/artifacts/:artifactId` | `repository:read` | Manifest artifact |
| GET | `/works/:workId/artifacts/:artifactId/download` | `repository:read`, `artifacts:download` | Tải PDF, Markdown, JSON, TEI, v.v. |
| GET | `/works/:workId/analysis-runs?limit=50` | `analysis:read` | Liệt kê analysis run READY |
| GET | `/works/:workId/analysis-runs/:runId` | `analysis:read` | Chi tiết run và link artifact |
| GET | `/works/:workId/analysis-runs/:runId/artifacts/:analysis-json\|fulltext-markdown\|source-pdf` | `analysis:read`, `artifacts:download` | Tải artifact theo vai trò trong run |

Taxonomy trả node được lưu sẵn; endpoint không gọi OpenAlex khi đọc. `parentId` nhận OpenAlex ID dạng `D...`, `F...`, `S...`, `T...`, hoặc URL OpenAlex tương ứng.

### Danh mục journal

`GET /journals` nhận `search` tùy chọn (nếu có phải từ 2 đến 200 ký tự) và truy vấn OpenAlex Sources với `type=journal`. Bỏ `search` để duyệt danh sách journal. `limit` mặc định 25, tối đa 50. `nextCursor` là cursor opaque; khi dùng cursor, giữ nguyên `search` và `limit`.

Mỗi journal được lưu/upsert trong Firestore collection `repositoryJournals`, định danh theo OpenAlex Source ID. Backend tra Crossref theo ISSN-L (hoặc ISSN đầu tiên hợp lệ) để bổ sung ISSN và publisher còn thiếu; lỗi Crossref không làm hỏng kết quả OpenAlex. Trang đầu của mỗi query được cache 24 giờ; metadata Crossref được lưu cùng bản ghi journal để tránh lookup lặp lại.

Các trường trả về gồm `journalId`, `openAlexId`, `displayName`, `issnL`, `issns`, `publisher`, `countryCode`, `isOpenAccess`, `isInDoaj`, `worksCount`, `citedByCount`, `homepageUrl`, `crossrefTitle`, `metadataSources` và `openAlexUpdatedAt`. `metadataSources` cho biết journal có metadata từ `OPENALEX` và/hoặc `CROSSREF`.

```http
GET /api/public/v1/repository/journals?search=computer%20science&limit=25
# Or browse journals without a search term:
GET /api/public/v1/repository/journals?limit=25
X-API-Key: <partner-key>
```

### Tìm kiếm Work

`GET /works` hỗ trợ các query:

| Tham số | Ý nghĩa |
|---|---|
| `domainId`, `fieldId`, `subfieldId`, `topicId` | Lọc theo OpenAlex taxonomy; có thể kết hợp |
| `q` | Chuỗi con không phân biệt hoa thường trong title, abstract, authors, keywords, journal, DOI và metadata bibliographic |
| `doi`, `openAlexId` | Định danh khoa học |
| `journal`, `language`, `publicationType` | Lọc metadata |
| `journalIssn` | So khớp ISSN chính xác sau chuẩn hóa; chỉ khớp Work có giá trị ISSN |
| `yearFrom`, `yearTo` | Khoảng năm bao gồm hai đầu |
| `hasPdf`, `hasFullText`, `hasAnalysis` | `true`/`false` |
| `limit` | 1–100, mặc định 25 |
| `cursor` | Cursor từ trang trước; gắn với bộ lọc hiện tại |

Các filter được kết hợp theo AND. `journal` tìm chuỗi con trong journal/venue; `journalIssn` đối sánh ISSN chính xác sau khi chuẩn hóa gạch nối và khoảng trắng. Work không có ISSN không khớp `journalIssn`. Chưa có journal catalog endpoint riêng; có thể dùng tìm theo tên rồi tổng hợp metadata qua các trang, nhưng chỉ ISSN mới là khóa nhận diện tạp chí chính xác trong API hiện tại.

Ví dụ:

```http
GET /api/public/v1/repository/works?domainId=D3&fieldId=F17&yearFrom=2021&hasPdf=true&limit=25
X-API-Key: <partner-key>
```

Response tìm kiếm có dạng `{ "isSuccess": true, "data": { "items": [...], "page": { "limit": 25, "nextCursor": "...", "scanLimitReached": false } }, "errors": null }`. Danh sách chỉ gồm Work mà API key có quyền đọc.

Tìm `q` hiện quét tối đa 1,000 ứng viên Firestore mỗi trang và lọc metadata ở application layer; đây là tìm bibliographic substring, chưa phải full-text search/ranking engine. Khi kho lớn hơn, cần thay bằng search index riêng. `scanLimitReached: true` báo rằng trang bị giới hạn bởi ngân sách quét. Cursor không hết hạn nhưng không đại diện snapshot; thay đổi dữ liệu giữa các trang có thể ảnh hưởng kết quả. Giữ nguyên filter, deduplicate bằng `workId` và reconcile theo `updatedAt`.

## Artifact và analysis run

Artifact manifest có `artifactId`, `workId`, `kind`, `version`, `checksum`, `checksumAlgorithm` (`SHA-256` khi có checksum), `contentType`, `sizeBytes`, `status`, lineage (`sourceArtifactId`, `processingRunId`), `provenance` (`source` `RECORDED`/`INFERRED`, `producer`, `parserVersion`), timestamps và API `downloadUrl`. Chi tiết provenance và schema structured sections xem `API_KHO_BAI_BAO_KHO_TONG.md`. `public_id`, storage key và credential không được trả cho caller. API chưa cam kết ID/version bất biến hay thời hạn lưu artifact.

Analysis run trả `runId`, `workId`, `status`, `reviewStatus`, `schemaVersion`, `source`, `provenance` và link tới analysis JSON/full-text/PDF. Payload JSON được giữ nguyên từ SLR Paper Fetcher; artifact có `PAPER_ANALYSIS_JSON` và `FETCHER_FULLTEXT_MARKDOWN`. Các run chưa `READY` không xuất hiện. Giá trị `NEEDS_HUMAN_REVIEW` là trạng thái review của analysis draft; không phải SLR extraction consensus hay screening decision.

Ví dụ lấy AIF/Toulmin JSON:

```text
GET /api/public/v1/repository/works/{workId}/analysis-runs
GET /api/public/v1/repository/works/{workId}/analysis-runs/{runId}/artifacts/analysis-json
```

## Lỗi

Lỗi dùng response chuẩn của backend: `{ "success": false, "error": { "code": "...", "message": "..." } }`. Các mã thường gặp gồm `UNAUTHORIZED`, `REPOSITORY_SCOPE_DENIED`, `WORK_NOT_FOUND`, `ARTIFACT_NOT_FOUND`, `ANALYSIS_RUN_NOT_FOUND`, `INVALID_REPOSITORY_QUERY`, `INVALID_CURSOR` và `RATE_LIMITED`.

## Vận hành

- Chỉ đọc Firestore `researchWorks`, taxonomy collections, artifact registry và `analysisRuns` hiện có; không tạo một bản sao kho hoặc chuyển project workflow.
- `q` không lập chỉ mục full-text; lọc chính xác theo taxonomy/định danh phù hợp hơn cho kho lớn.
- API key config được validate khi nhận request; cấu hình sai trả `REPOSITORY_API_MISCONFIGURED` mà không ghi secret vào log.
- Không chạy migration hoặc xóa Cloudinary/Firestore data khi bật API.

## AP-RKB data contract additions

Batch reads, facets, incremental updates, expanded metadata/rights, and structured-section additions are documented in [AP-RKB Repository API Addendum](./AP_RKB_REPOSITORY_API_ADDENDUM.md). OpenAPI is published at `/repository-api-docs`.
