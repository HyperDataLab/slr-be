# API kho bài báo khoa học dùng chung

> Tài liệu dành cho ứng dụng bên thứ ba cần tìm bài báo trong kho SLR và lấy metadata, PDF, full-text hoặc kết quả phân tích AIF/Toulmin.

## Cơ sở API

```text
/api/public/v1/repository
```

Mọi request cần header `X-API-Key`. Global Admin quản lý client và quyền tại **Admin → Repository API** (`/admin/repository-api`). API key đầy đủ chỉ hiển thị một lần lúc tạo/đổi key; Firestore lưu hash thay vì key thô. API chỉ đọc kho canonical `researchWorks`, taxonomy OpenAlex, Artifact Registry và các analysis run đã hoàn tất. API không thay đổi screening, QA, extraction hay consensus của project.

## Cấu hình API key

Tạo client mới trực tiếp trong trang Admin. Chọn các scope `repository:read`, `analysis:read`, `artifacts:download` và project được phép. **All projects** cấp quyền cho Work thuộc mọi project thông thường; tài nguyên `RESTRICTED` vẫn cần project ID cụ thể. Không chọn project nào đồng nghĩa chỉ đọc tài nguyên `SYSTEM_WIDE`.

Document Firestore `repositoryApiClients/{clientId}` lưu metadata và hash, không lưu API key thô:

```json
{
  "clientId": "partner-a",
  "displayName": "Partner A",
  "apiKeyHash": "<sha256-hash>",
  "keyPrefix": "<8-char-prefix>",
  "scopes": ["repository:read", "analysis:read", "artifacts:download"],
  "allowedProjectIds": ["*"],
  "isActive": true,
  "createdAt": "<ISO-8601>",
  "updatedAt": "<ISO-8601>"
}
```

Scopes:

| Scope | Quyền |
|---|---|
| `repository:read` | Taxonomy, tìm Work, metadata, artifact manifest và download artifact thông thường |
| `analysis:read` | Danh sách và chi tiết các analysis run |
| `artifacts:download` | Tải nội dung file; tải artifact phân tích cần thêm `analysis:read` |

Work/artifact có quyền `SYSTEM_WIDE` đọc được bởi mọi client đã xác thực. Đặt `allowedProjectIds: ["*"]` để cho phép client đọc mọi tài nguyên `PROJECT_SCOPED`; wildcard không mở quyền với tài nguyên `RESTRICTED`, loại này cần project ID được cấp rõ ràng. Nếu để `allowedProjectIds: []`, client chỉ đọc tài nguyên `SYSTEM_WIDE`. API không trả Cloudinary URL hoặc `public_id`; file được backend tải và stream sau khi kiểm tra quyền. File trả về có `Cache-Control: private, no-store`.

## Danh sách endpoint

| Method | Endpoint | Scope | Mục đích |
|---|---|---|---|
| `GET` | `/taxonomy?level={domain\|field\|subfield\|topic}` | `repository:read` | Phân trang taxonomy đã lưu trong Firestore |
| `GET` | `/taxonomy/:level/:taxonId` | `repository:read` | Lấy một node taxonomy |
| `GET` | `/taxonomy/:level/:taxonId/children` | `repository:read` | Lấy cấp con trực tiếp |
| `GET` | `/works` | `repository:read` | Tìm bài báo theo lĩnh vực, từ khóa, định danh, năm và availability |
| `GET` | `/works/:workId` | `repository:read` | Metadata canonical, phân loại, availability và links |
| `GET` | `/works/:workId/metadata?format=json\|ris\|bibtex` | `repository:read` | Lấy metadata hoặc export bibliography |
| `GET` | `/works/:workId/artifacts` | `repository:read` | Liệt kê artifact READY của Work |
| `GET` | `/works/:workId/artifacts/:artifactId` | `repository:read` | Xem manifest artifact |
| `GET` | `/works/:workId/artifacts/:artifactId/download` | `repository:read` + `artifacts:download` | Tải PDF, Markdown, JSON, TEI và artifact khác |
| `GET` | `/works/:workId/analysis-runs` | `analysis:read` | Liệt kê analysis run READY |
| `GET` | `/works/:workId/analysis-runs/:runId` | `analysis:read` | Xem provenance, review status và links của run |
| `GET` | `/works/:workId/analysis-runs/:runId/artifacts/:artifactType` | `analysis:read` + `artifacts:download` | Tải JSON phân tích, Markdown hoặc PDF nguồn theo run |

`artifactType` nhận `analysis-json`, `fulltext-markdown` hoặc `source-pdf`. Một số loại artifact ở endpoint manifest có thể là `SOURCE_PDF`, `METADATA_SNAPSHOT`, `GROBID_TEI`, `FULLTEXT_MARKDOWN`, `STRUCTURED_SECTIONS`, `REFERENCES`, `TABLES`, `FIGURES`, `PAPER_ANALYSIS_JSON` và `FETCHER_FULLTEXT_MARKDOWN`.

## Tìm bài báo theo lĩnh vực

`GET /works` nhận các query sau:

| Query | Ví dụ | Mô tả |
|---|---|---|
| `domainId` | `D3` | OpenAlex Domain |
| `fieldId` | `F17` | OpenAlex Field |
| `subfieldId` | `S123` | OpenAlex Subfield |
| `topicId` | `T456` | OpenAlex Topic |
| `q` | `federated learning` | Tìm chuỗi trong metadata bibliographic |
| `doi` | `10.1234/example` | DOI |
| `openAlexId` | `W123456789` | OpenAlex Work ID |
| `journal` | `Nature` | Journal/venue, tìm chuỗi con |
| `language` | `en` | Mã ngôn ngữ |
| `publicationType` | `journal-article` | Loại công bố |
| `yearFrom`, `yearTo` | `2020`, `2025` | Khoảng năm, bao gồm hai đầu |
| `hasPdf`, `hasFullText`, `hasAnalysis` | `true` hoặc `false` | Lọc theo nội dung sẵn có |
| `limit` | `25` | 1–100; mặc định 25 |
| `cursor` | Giá trị trang trước | Lấy trang tiếp theo, chỉ dùng với cùng bộ lọc |

Ví dụ lấy bài thuộc một field trong khoảng năm và có PDF:

```bash
curl -G 'https://<slr-api-host>/api/public/v1/repository/works' \
  -H 'X-API-Key: <partner-api-key>' \
  --data-urlencode 'domainId=D3' \
  --data-urlencode 'fieldId=F17' \
  --data-urlencode 'yearFrom=2021' \
  --data-urlencode 'yearTo=2025' \
  --data-urlencode 'hasPdf=true' \
  --data-urlencode 'limit=25'
```

Response bọc trong `data`; kết quả có `items` và `page.nextCursor`:

```json
{
  "isSuccess": true,
  "data": {
    "items": [
      {
        "workId": "work_...",
        "metadata": { "title": "Example paper", "publicationYear": 2024 },
        "identifiers": { "doi": "10.1234/example" },
        "classification": { "domainIds": [], "fieldIds": [], "subfieldIds": [], "topicIds": [] },
        "availability": { "hasPdf": true, "hasFullText": true, "hasAnalysis": true },
        "links": { "self": "...", "metadata": "...", "artifacts": "...", "analyses": "..." }
      }
    ],
    "page": { "limit": 25, "nextCursor": null, "scanLimitReached": false }
  },
  "errors": null
}
```

Taxonomy ID có thể gửi dạng `D3` hoặc URL `https://openalex.org/D3`. Danh sách taxonomy được đọc từ Firestore; các endpoint này không gọi OpenAlex trực tiếp.

## Lấy metadata và file

Chi tiết Work:

```http
GET /api/public/v1/repository/works/{workId}
X-API-Key: <partner-api-key>
```

Export metadata:

```http
GET /api/public/v1/repository/works/{workId}/metadata?format=json
GET /api/public/v1/repository/works/{workId}/metadata?format=ris
GET /api/public/v1/repository/works/{workId}/metadata?format=bibtex
```

Liệt kê file PDF của Work và tải file:

```http
GET /api/public/v1/repository/works/{workId}/artifacts?kind=SOURCE_PDF
GET /api/public/v1/repository/works/{workId}/artifacts/{artifactId}/download
```

Manifest trả `artifactId`, `kind`, `version`, SHA-256 `checksum`, `contentType`, `sizeBytes`, trạng thái, lineage và API `downloadUrl`. Chỉ artifact trạng thái `READY` và caller được phép đọc mới được trả về.

## Lấy JSON AIF/Toulmin và Markdown

```http
GET /api/public/v1/repository/works/{workId}/analysis-runs
X-API-Key: <partner-api-key>

GET /api/public/v1/repository/works/{workId}/analysis-runs/{runId}
X-API-Key: <partner-api-key>

GET /api/public/v1/repository/works/{workId}/analysis-runs/{runId}/artifacts/analysis-json
X-API-Key: <partner-api-key>

GET /api/public/v1/repository/works/{workId}/analysis-runs/{runId}/artifacts/fulltext-markdown
X-API-Key: <partner-api-key>
```

Run manifest gồm `runId`, `workId`, `status`, `reviewStatus`, `schemaVersion`, `source`, `provenance` và link tới JSON/Markdown/PDF nguồn. Payload JSON được giữ nguyên theo định dạng của SLR Paper Fetcher. Analysis draft vẫn cần con người review và không được xem là extraction consensus hoặc quyết định screening của SLR.

## Phân trang và giới hạn tìm kiếm

Taxonomy và Work trả `nextCursor`. Work search hỗ trợ tối đa 100 kết quả mỗi trang và quét nhiều nhất 1.000 ứng viên Firestore cho mỗi request. `q` là tìm chuỗi con trong metadata bibliographic, chưa tìm trong nội dung toàn văn. Khi `scanLimitReached: true`, hãy tiếp tục bằng cursor; kho lớn cần search index riêng để tìm toàn văn và xếp hạng liên quan.

Giới hạn hiện tại: 120 request/phút theo API client và IP, được giữ trong bộ nhớ mỗi backend process.

## Lỗi thường gặp

| HTTP | Code | Ý nghĩa |
|---:|---|---|
| 401 | `UNAUTHORIZED` | Thiếu hoặc sai API key |
| 403 | `REPOSITORY_SCOPE_DENIED` | API key thiếu scope |
| 400 | `INVALID_REPOSITORY_QUERY` | Query tìm kiếm không hợp lệ |
| 404 | `WORK_NOT_FOUND`, `ARTIFACT_NOT_FOUND`, `ANALYSIS_RUN_NOT_FOUND` | Không tìm thấy hoặc không được phép truy cập tài nguyên |
| 429 | `RATE_LIMITED` | Vượt giới hạn request |
| 503 | `REPOSITORY_API_MISCONFIGURED` | Cấu hình API clients không hợp lệ |

Response lỗi theo format backend: `{ "success": false, "error": { "code": "...", "message": "..." } }`.

## Tài liệu kỹ thuật đầy đủ

Contract chi tiết về schema response và quy tắc lưu trữ nằm tại [`PUBLIC_RESEARCH_REPOSITORY_API.md`](./PUBLIC_RESEARCH_REPOSITORY_API.md). Danh sách route cũng được sinh vào `GET /api-docs.json` và Swagger UI của backend.
