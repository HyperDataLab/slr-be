# API kho bài báo dùng chung của SLR

> Hướng dẫn tích hợp cho bên thứ ba cần tìm và đọc các bài báo đã có trong kho SLR, lấy metadata, PDF/full-text/artifact và kết quả phân tích. Tài liệu này tập trung vào Public Repository API của SLRS; không mô tả API tìm kiếm Crossref/OpenAlex, nhập bài vào project hay workflow screening/QA.

## 1. Phạm vi và base URL

API chỉ đọc dữ liệu canonical trong repository: Work, taxonomy đã đồng bộ, artifact đã đăng ký và analysis run đủ điều kiện. API không tạo Work, upload PDF, tìm PDF trên Internet, sửa project, screening, QA, extraction hoặc consensus.

Base path:

~~~text
https://<slr-api-host>/api/public/v1/repository
~~~

Ví dụ endpoint tìm kiếm:

~~~text
GET https://<slr-api-host>/api/public/v1/repository/works
~~~

Mọi request phải gửi:

~~~http
X-API-Key: <repository-api-key>
~~~

Các response JSON thành công thường theo dạng { "isSuccess": true, "data": ..., "errors": null }. Endpoint export metadata trả nội dung file trực tiếp; endpoint download trả byte stream. Lỗi dùng dạng { "success": false, "error": { "code": "...", "message": "..." } }.

## 2. Cấp quyền API client

Global Admin tạo client ở **Admin → Repository API**. Key chỉ hiển thị một lần khi tạo hoặc rotate. Backend lưu SHA-256 hash và key prefix, không lưu key thô. Không đặt key trong URL/query, frontend public, source control hay log.

Khi tạo client cần Client ID, tên hiển thị, scopes và project permissions. Client ID tối đa 100 ký tự, chỉ gồm chữ/số, dấu chấm, gạch dưới, gạch ngang. Display name dài 1–120 ký tự. Scopes và project ID phải duy nhất; không kết hợp wildcard * với project cụ thể.

| Scope | Quyền |
|---|---|
| repository:read | Taxonomy, tìm Work, metadata và artifact manifest. Cần artifacts:download để tải file. |
| analysis:read | Liệt kê và đọc analysis run. |
| artifacts:download | Tải byte stream artifact; tải artifact theo run cần thêm analysis:read. |

Visibility được áp dụng cho Work và artifact:

| Visibility | Quy tắc |
|---|---|
| SYSTEM_WIDE | Có scope phù hợp là đọc được, không cần project grant. |
| PROJECT_SCOPED | Client cần project grant giao với danh sách project của tài nguyên. Wildcard * được chấp nhận. |
| RESTRICTED | Cần project ID cụ thể trùng với grant; wildcard không đủ. |

Project permissions để trống chỉ đọc tài nguyên SYSTEM_WIDE. Lựa chọn All projects trong Admin tương ứng wildcard *. Work không tồn tại và Work caller không được xem đều trả WORK_NOT_FOUND để không làm lộ dữ liệu. Vô hiệu hóa client chặn key; rotate làm key cũ mất hiệu lực ngay.

## 3. Danh sách endpoint

Ghép từng path với base path ở mục 1.

| Method | Path | Scope | Chức năng |
|---|---|---|---|
| GET | /taxonomy | repository:read | Liệt kê taxonomy theo cấp và parent. |
| GET | /taxonomy/:level/:taxonId | repository:read | Đọc một node taxonomy. |
| GET | /taxonomy/:level/:taxonId/children | repository:read | Liệt kê node con. Topic trả mảng rỗng. |
| GET | /works | repository:read | Tìm Work mà client có quyền đọc. |
| GET | /analysis-schemas | analysis:read | Liệt kê schema analysis được hỗ trợ. |
| GET | /analysis-schemas/:schemaVersion | analysis:read | Lấy JSON Schema theo version. |
| GET | /analysis-schemas/:schemaVersion/example | analysis:read | Lấy JSON mẫu tổng hợp, không chứa dữ liệu thật. |
| GET | /artifact-schemas | repository:read | Liệt kê schema của artifact dẫn xuất (hiện có `structured-sections.v1`). |
| GET | /artifact-schemas/:schemaVersion | repository:read | JSON Schema theo version. |
| GET | /artifact-schemas/:schemaVersion/example | repository:read | Ví dụ sinh bởi builder thật, kèm Markdown để kiểm offset. |
| GET | /works/:workId | repository:read | Metadata canonical, identifiers, classification, availability và links. |
| GET | /works/:workId/metadata | repository:read | Export JSON, RIS hoặc BibTeX. |
| GET | /works/:workId/artifacts | repository:read | Liệt kê artifact READY. |
| GET | /works/:workId/artifacts/:artifactId | repository:read | Đọc manifest artifact. |
| GET | /works/:workId/artifacts/:artifactId/download | repository:read + artifacts:download | Tải file artifact. |
| GET | /works/:workId/analysis-runs | analysis:read | Liệt kê analysis runs READY có artifact được phép đọc. |
| GET | /works/:workId/analysis-runs/:runId | analysis:read | Đọc run manifest và provenance. |
| GET | /works/:workId/analysis-runs/:runId/artifacts/:artifactType | analysis:read + artifacts:download | Tải output theo vai trò trong run. |

Mọi public endpoint đều cần X-API-Key. Các path này chỉ có GET.

## 4. Tìm Work — GET /works

### Query parameters

Query strict: field không được hỗ trợ hoặc giá trị không hợp lệ sẽ bị từ chối. ID taxonomy nhận ID ngắn như D3, F17, S123, T456 hoặc URL OpenAlex tương ứng.

| Tham số | Giới hạn | Ý nghĩa |
|---|---|---|
| domainId, fieldId, subfieldId, topicId | 1–200 ký tự | Lọc theo OpenAlex taxonomy; có thể kết hợp, mọi filter gửi lên đều phải khớp. |
| q | 1–200 ký tự | Tìm chuỗi con không phân biệt hoa thường trong title, abstract, authors, keywords, DOI, journal/venue và bibliographic metadata. Không tìm trong PDF/full text. |
| doi | 1–300 ký tự | DOI được chuẩn hóa trước khi so khớp. |
| openAlexId | 1–200 ký tự | OpenAlex Work ID hợp lệ. |
| journal | 1–300 ký tự | Chuỗi con trong journal/venue, không phân biệt hoa thường. |
| journalIssn | 4–20 ký tự | So khớp chính xác ISSN sau chuẩn hóa dấu câu/khoảng trắng và chữ X; chỉ tìm Work có trường ISSN. |
| language | 1–30 ký tự | So khớp chính xác, không phân biệt hoa thường. |
| publicationType | 1–100 ký tự | So khớp chính xác, không phân biệt hoa thường. |
| yearFrom, yearTo | số nguyên 1000–3000 | Khoảng năm bao gồm hai đầu; yearFrom phải <= yearTo. |
| hasPdf, hasFullText, hasAnalysis | true hoặc false | Lọc theo availability. hasAnalysis nghĩa là có analysis JSON READY mà caller được phép đọc. |
| limit | số nguyên 1–100; mặc định 25 | Kích thước trang. |
| cursor | tối đa 512 ký tự | Giá trị page.nextCursor của trang trước. |

Các filter gửi cùng request được áp dụng theo điều kiện AND. `journal` là tìm chuỗi con không phân biệt hoa thường trong tên journal/venue; `journalIssn` là định danh chính xác sau khi bỏ gạch nối và khoảng trắng, và chấp nhận ký tự kiểm tra `X`. Work thiếu ISSN không khớp filter `journalIssn`. Nếu gửi cả hai filter, Work phải khớp ISSN và đồng thời khớp chuỗi tên journal. `journalIssn` là tham số tùy chọn; bỏ filter này không ảnh hưởng các truy vấn `/works` thông thường.

Module hiện không có endpoint journal catalog riêng. Khi chưa biết ISSN, client có thể tìm theo `journal`, tiếp tục các trang bằng `nextCursor`, rồi tự tổng hợp tên journal/ISSN từ metadata trả về. Tên journal có thể trùng hoặc có alias, vì vậy kết quả đó không tương đương với nhận diện chắc chắn bằng ISSN.

Ví dụ:

~~~bash
curl -G 'https://<slr-api-host>/api/public/v1/repository/works' \
  -H 'X-API-Key: <repository-api-key>' \
  --data-urlencode 'fieldId=F17' \
  --data-urlencode 'q=federated learning' \
  --data-urlencode 'yearFrom=2021' \
  --data-urlencode 'yearTo=2025' \
  --data-urlencode 'hasPdf=true' \
  --data-urlencode 'limit=25'
~~~

Response rút gọn:

~~~json
{
  "isSuccess": true,
  "data": {
    "items": [{
      "workId": "work_abc123",
      "metadata": {
        "title": "Example paper",
        "abstract": "Abstract...",
        "authors": [{ "name": "Nguyen A" }],
        "doi": "10.1234/example",
        "publicationYear": 2024,
        "journal": "Example Journal",
        "journalIssn": "1234-567X"
      },
      "identifiers": { "doi": "10.1234/example", "openAlexId": "https://openalex.org/W123456789", "external": {}, "aliases": [] },
      "classification": { "topicIds": [], "subfieldIds": [], "fieldIds": [], "domainIds": [] },
      "availability": { "hasPdf": true, "hasFullText": true, "hasAnalysis": false, "processingStatus": "COMPLETED" },
      "updatedAt": "2026-10-20T10:00:00.000Z",
      "links": {
        "self": "/api/public/v1/repository/works/work_abc123",
        "metadata": "/api/public/v1/repository/works/work_abc123/metadata",
        "artifacts": "/api/public/v1/repository/works/work_abc123/artifacts",
        "analyses": "/api/public/v1/repository/works/work_abc123/analysis-runs"
      }
    }],
    "page": { "limit": 25, "nextCursor": null, "scanLimitReached": false }
  },
  "errors": null
}
~~~

Metadata tùy record; đừng giả định mọi bài đều có abstract, DOI, năm, PDF hoặc classification.

### Phân trang và search behavior

- Khi nextCursor khác null, gửi lại cùng filter và cursor đó. Có thể thay limit.
- Cursor gắn với filter; nếu đổi filter, API trả INVALID_CURSOR.
- Cursor hiện không hết hạn theo thời gian nhưng không tạo snapshot dữ liệu. Work được thêm/xóa/sửa trong khi phân trang có thể ảnh hưởng các trang sau; consumer nên deduplicate bằng workId và hòa giải theo updatedAt.
- Kết quả đi theo document ID Firestore, không xếp hạng theo mức độ liên quan.
- Mỗi request quét tối đa 1.000 candidate. scanLimitReached=true báo đã chạm ngân sách quét; dùng nextCursor để tiếp tục.
- q là tìm bibliographic substring, không phải full-text search hoặc search engine có ranking.

## 5. Work metadata

### Work detail — GET /works/:workId

~~~bash
curl 'https://<slr-api-host>/api/public/v1/repository/works/work_abc123' \
  -H 'X-API-Key: <repository-api-key>'
~~~

workId là canonical ID do SLR trả về, không mặc định là DOI, OpenAlex ID hoặc project ID. data trả:

- metadata: canonicalMetadata gồm title, normalized title, abstract, authors, DOI, external identifiers, publication date/year, journal/venue, volume, issue, pages, publisher, language, publication type, keywords.
- identifiers: DOI, OpenAlex ID, external IDs và aliases.
- classification: primaryTopicId, topicIds, subfieldIds, fieldIds, domainIds, taxonomyVersion.
- availability: hasPdf, hasFullText, hasAnalysis nếu có, artifact hiện hành và processingStatus.
- metadataProvenance, createdAt, updatedAt.
- links tương đối tới self, metadata, artifacts và analysis runs.

Nếu không tồn tại hoặc không được phép đọc, trả 404 WORK_NOT_FOUND.

### Metadata export — GET /works/:workId/metadata

Query format nhận json (mặc định), ris hoặc bibtex.

~~~bash
curl -L 'https://<slr-api-host>/api/public/v1/repository/works/work_abc123/metadata?format=ris' \
  -H 'X-API-Key: <repository-api-key>' \
  -o work_abc123.ris
~~~

| Format | Content-Type | Kết quả |
|---|---|---|
| json | application/json; charset=utf-8 | File JSON gồm workId, schemaVersion, metadata, identifiers, classification, provenance. JSON không nằm trong response envelope. |
| ris | application/x-research-info-systems; charset=utf-8 | Bibliography cơ bản: title, author, abstract, year, journal/venue, DOI, keywords, Work ID. |
| bibtex | application/x-bibtex; charset=utf-8 | BibTeX entry với các field có dữ liệu; key sinh từ DOI hoặc Work ID. |

Các format trả Content-Disposition: attachment và Cache-Control: private, no-store. RIS/BibTeX không bảo toàn mọi field canonical. Format không hỗ trợ trả INVALID_METADATA_FORMAT.

## 6. Taxonomy

Taxonomy được đọc từ snapshot Firestore, không gọi OpenAlex khi endpoint được dùng.

### Danh sách — GET /taxonomy

~~~http
GET /api/public/v1/repository/taxonomy?level=field&parentId=D3&limit=50
X-API-Key: <repository-api-key>
~~~

| Query | Bắt buộc | Giá trị |
|---|---:|---|
| level | Có | domain, field, subfield hoặc topic. |
| parentId | Không | OpenAlex ID ngắn hoặc URL. |
| limit | Không | 1–100, mặc định 50. |
| cursor | Không | ID node từ nextCursor. |

data gồm items, nextCursor, taxonomyVersion, synchronizedAt. Cấp con theo thứ tự domain → field → subfield → topic. Cursor dùng lại với cùng level và parent.

### Node và children

~~~text
GET /api/public/v1/repository/taxonomy/{level}/{taxonId}
GET /api/public/v1/repository/taxonomy/{level}/{taxonId}/children?limit=50&cursor=...
~~~

Endpoint children trả cấp ngay dưới node; topic trả trang rỗng. Lỗi: INVALID_TAXONOMY_ID, INVALID_TAXONOMY_LEVEL, TAXONOMY_NODE_NOT_FOUND hoặc INVALID_TAXONOMY_QUERY.

## 7. Artifact, PDF và full text

Chỉ artifact READY và caller được phép đọc mới được hiển thị.

| kind | Nội dung thường gặp |
|---|---|
| SOURCE_PDF | PDF nguồn. |
| METADATA_SNAPSHOT | Snapshot metadata. |
| GROBID_TEI | TEI XML. |
| FULLTEXT_MARKDOWN | Full-text Markdown. |
| STRUCTURED_SECTIONS | Các section và đoạn văn của full text, kèm offset vào Markdown và đường dẫn TEI (xem mục dưới). |
| REFERENCES | References trích xuất. |
| TABLES | Dữ liệu bảng. |
| FIGURES | Dữ liệu hình. |
| PAPER_ANALYSIS_JSON | JSON analysis được đăng ký như artifact. |
| FETCHER_FULLTEXT_MARKDOWN | Markdown từ luồng analysis tương thích. |

### Structured sections

Artifact `STRUCTURED_SECTIONS` (JSON, schema `structured-sections.v1`) được dựng từ TEI của GROBID và căn vào **Markdown của cùng lần xử lý**. Nó được tạo ngay khi worker PDF xử lý xong, hoặc bổ sung cho Work cũ bằng `npm run backfill:structured-sections` (mặc định dry-run, thêm `-- --apply` để ghi). Lấy schema tại `GET /artifact-schemas/structured-sections.v1`.

- Mỗi section: `sectionId` (`sec-body-1`, `sec-back-1`…, ổn định với cùng TEI và `parserVersion`), `part` (`body` hoặc `back`), `number`, `heading`, `level`, `headingRange`, `teiPath`.
- Mỗi đoạn: `paragraphId` (`sec-body-1-p1`…), `text`, `markdownRange`, `teiPath`. Mục danh sách là một đoạn bắt đầu bằng `- `.
- **Offset:** nửa mở `[start, end)` trên chuỗi Markdown, đơn vị UTF-16 code unit (chỉ số chuỗi JavaScript; ký tự ngoài BMP như emoji tính 2). Decode file Markdown bằng UTF-8 rồi mới cắt. Bất biến: `markdown.slice(start, end) === text` (với heading là cả dòng, gồm các dấu `#`).
- **Markdown nào:** artifact có `source.markdownArtifactId` trỏ tới `FULLTEXT_MARKDOWN` mà offset áp dụng. Đừng dùng offset trên Markdown của run khác. `source.teiArtifactId` là TEI nguồn, cũng là `sourceArtifactId` trong manifest.
- **`teiPath`:** dạng XPath, chỉ số từ 1, bỏ namespace, ví dụ `/TEI/text/body/div[2]/p[3]`. Chỉ số đếm mọi phần tử cùng tên (kể cả `head`, `figure` bị bỏ qua). Đoạn gốc `/TEI/text/body` không có chỉ số vì là phần tử duy nhất.
- **`alignment`:** `COMPLETE` khi mọi heading và đoạn đều được căn. `PARTIAL` khi có mục không tìm thấy trong Markdown: mục đó giữ `text` nhưng `markdownRange` là null; `unaligned` là số mục.
- **Không có:** số trang PDF và bounding box. GROBID chưa được yêu cầu trả tọa độ, nên không có mapping về PDF.
- **Chưa làm:** `REFERENCES`, `TABLES`, `FIGURES` vẫn là kind khai báo chưa có artifact nào được tạo.

Đã kiểm với GROBID 0.9.1 trên hai bài báo thật: mọi `teiPath` trỏ đúng phần tử XML chứa đoạn văn và mọi offset cắt ra đúng `text`.

### Liệt kê — GET /works/:workId/artifacts

~~~http
GET /api/public/v1/repository/works/work_abc123/artifacts?kind=SOURCE_PDF&limit=50
X-API-Key: <repository-api-key>
~~~

kind tùy chọn; limit là số nguyên 1–100, mặc định 50. data là mảng manifest, hiện không có cursor. Service chỉ xét tối đa 500 artifact mới nhất theo createdAt trước khi lọc READY/kind/quyền, vì vậy danh sách không phải lịch sử vô hạn.

Manifest dùng chung cho mọi loại artifact (PDF, Markdown, TEI, structured sections, analysis), cả ở danh sách artifact lẫn trong run analysis. Gồm artifactId, workId, kind, version, checksum, checksumAlgorithm, contentType, sizeBytes, status, sourceArtifactId, processingRunId, provenance, createdAt, updatedAt và downloadUrl. checksumAlgorithm là SHA-256 nếu checksum có giá trị, ngược lại null. Không trả Cloudinary public_id, URL storage hoặc secret.

**Lineage:** `sourceArtifactId` là artifact đầu vào trực tiếp (PDF → TEI/Markdown; TEI → structured sections); `processingRunId` nhóm các artifact sinh ra trong cùng một lần xử lý.

**Provenance:** `provenance = { source, producer, parserVersion }`.

| Trường | Ý nghĩa |
|---|---|
| `source` | `RECORDED`: ghi lúc tạo artifact. `INFERRED`: artifact tạo trước khi có provenance, `producer.type` chỉ suy từ `kind`, `version` luôn null; không nên dựa vào. |
| `producer.type` | `GROBID`, `PAPER_FETCHER`, `SYSTEM_DERIVED`, `USER_UPLOAD` hoặc `UNKNOWN`. |
| `producer.name`, `producer.version` | Tên và phiên bản công cụ. Với GROBID, `version` là phiên bản server (ví dụ `0.9.1`), null nếu lúc đó không đọc được. |
| `producer.provider`, `producer.model`, `producer.promptVersions` | Chỉ có nghĩa với analysis từ Paper Fetcher; null với artifact khác. |
| `parserVersion` | Phiên bản bộ parse TEI và render Markdown (hiện `slr-tei-parser/1`). Null với artifact không qua parser. |

Hiện chỉ Markdown/TEI do worker PDF, structured sections và analysis có provenance `RECORDED`. PDF gốc và metadata snapshot luôn là `INFERRED`: PDF có thể do người dùng tải lên hoặc nhập từ nguồn khác nên chưa phân biệt được.

### Manifest cụ thể — GET /works/:workId/artifacts/:artifactId

Trả { isSuccess, data: <manifest>, errors: null }. Không tồn tại, chưa READY hoặc không được phép đọc đều trả ARTIFACT_NOT_FOUND.

### Download — GET /works/:workId/artifacts/:artifactId/download

~~~bash
curl -L 'https://<slr-api-host>/api/public/v1/repository/works/work_abc123/artifacts/artifact_xyz/download' \
  -H 'X-API-Key: <repository-api-key>' \
  -o source.pdf
~~~

Cần repository:read và artifacts:download. Response thành công là byte stream; Content-Type theo file, Content-Disposition là attachment, Cache-Control là private, no-store, Content-Length có thể được gửi nếu biết. Backend kiểm tra quyền rồi stream file từ storage. downloadUrl là relative path; request vẫn cần X-API-Key.

## 8. Analysis runs và kết quả

Chỉ analysis run READY có ít nhất một artifact mà client được phép đọc mới xuất hiện.

### Liệt kê — GET /works/:workId/analysis-runs

~~~http
GET /api/public/v1/repository/works/work_abc123/analysis-runs?limit=50
X-API-Key: <repository-api-key>
~~~

Cần analysis:read. limit mặc định 50, số nguyên 1–100. data là mảng theo thứ tự mới nhất trước; hiện không có cursor.

### Chi tiết — GET /works/:workId/analysis-runs/:runId

data chứa runId, workId, status, reviewStatus, schemaVersion, source, sourceRunId, provenance, sourcePdfArtifactId, artifacts (analysisJson, fullTextMarkdown, sourcePdf), createdAt và completedAt. Mỗi artifact summary có artifactId, kind, version, contentType, sizeBytes, checksum và downloadUrl.

reviewStatus là review status của analysis run; không phải screening decision, extraction consensus hoặc QA của project. Nên lưu provenance và schemaVersion khi đồng bộ.

#### Schema version

`schemaVersion` của run được suy ra từ `analysis_payload.schema_version` trong chính payload, không phải hằng số cố định. `schemaSupport` cho biết API có mô tả được version đó không:

| schemaSupport | Ý nghĩa |
|---|---|
| `SUPPORTED` | Có trong danh sách `GET /analysis-schemas`; có JSON Schema và sample. |
| `UNKNOWN` | Version chưa đăng ký. Run vẫn được nhận và trả về nguyên vẹn, `schemaVersion` có dạng `paper-fetcher-analysis.v<payload version>`. Client nên tự kiểm tra trước khi parse. |

Hiện chỉ có `paper-fetcher-analysis.v1` (payload `schema_version` = `1`). Các trường bắt buộc: `analysis.doi`, `analysis.draft` (10 trường chuỗi), `analysis.argumentation.{analysis_payload.schema_version, graph.{nodes,edges}, propositions, relations, sections}`. Phần argumentation (hình dạng từng phần tử của `graph`, `propositions`, `relations`, `sections`, `evidence_ledger`, `claim_register`, `arguments`, `quality_assessments`) **chủ ý để mở** và do Paper Fetcher quản lý; có thể thêm trường mà không đổi version. Các trường có thể thiếu hoặc `null`: `status`, `provider`, `model`, `id`, `prompt_versions`, `validation`, `reviews`, `graph.version`.

`GET /analysis-schemas/:schemaVersion/example` trả `meta.sampleKind` (danh sách `/analysis-schemas` cũng có `sampleKind` và `payloadSchemaVersions` cho từng version). Hiện là `SIMULATED`: sample dựng theo tài liệu và test fixture, chưa phải payload thật của Paper Fetcher, và hình dạng bên trong các mảng argumentation chỉ mang tính minh họa.

#### Chọn run

`GET /works/:workId/analysis-runs` chỉ trả run `READY` có artifact client được phép đọc, mới nhất trước. Mỗi phần tử có `recommended`:

- `recommended: true` cho **một** run: run mới nhất có `schemaSupport = SUPPORTED`. Nếu không có run nào `SUPPORTED` thì không run nào được đánh dấu.
- `recommended` được tính trên toàn bộ run khớp bộ lọc **trước khi** áp `limit`, nên có thể không xuất hiện trong trang bị cắt bởi `limit`.
- Quy tắc này không dựa vào `reviewStatus`, vì hiện mọi run đều là `NEEDS_HUMAN_REVIEW`.
- Lọc theo version bằng `?schemaVersion=paper-fetcher-analysis.v1`; `recommended` khi đó tính trong tập đã lọc.
- Một Work có thể có run từ nhiều project. `GET .../analysis-runs/:runId` (chi tiết) không có trường `recommended`.

#### reviewStatus và provenance

- `reviewStatus`: kiểu khai báo gồm `DRAFT` và `NEEDS_HUMAN_REVIEW`, nhưng hiện mọi run được ghi là `NEEDS_HUMAN_REVIEW` và chưa có luồng nào đổi trạng thái. Coi đây là bản nháp của AI cần người duyệt.
- `provenance`: `provider`, `model`, `promptVersions` (có thể `null`), `receivedAt` (thời điểm SLR nhận), `sourceSchemaVersion` (`analysis_payload.schema_version` gốc, có thể là số hoặc chuỗi). `sourceRunId` là run ID bên Paper Fetcher.

### Tải artifact — GET /works/:workId/analysis-runs/:runId/artifacts/:artifactType

artifactType chỉ nhận:
- analysis-json: JSON phân tích.
- fulltext-markdown: Markdown gắn với run.
- source-pdf: PDF nguồn gắn với run.

~~~bash
curl -L 'https://<slr-api-host>/api/public/v1/repository/works/work_abc123/analysis-runs/run_123/artifacts/analysis-json' \
  -H 'X-API-Key: <repository-api-key>' \
  -o analysis.json
~~~

Cần cả analysis:read và artifacts:download. Run không có artifact tương ứng trả ARTIFACT_NOT_FOUND. JSON giữ schema đã lưu; kiểm tra schemaVersion trước khi parse.

### Lấy JSON Schema và ví dụ an toàn

~~~text
GET /api/public/v1/repository/analysis-schemas
GET /api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1
GET /api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1/example
~~~

Các endpoint này cần `analysis:read`. Hiện chỉ có version `paper-fetcher-analysis.v1`. Schema định nghĩa envelope và trường bắt buộc; các đối tượng argumentation lồng nhau được để mở để tương thích với phần mở rộng của nguồn. Endpoint example trả dữ liệu tổng hợp, không phải output của một bài/run thật.

Run hiện được lưu với `source: SLR_PAPER_FETCHER` và `reviewStatus: NEEDS_HUMAN_REVIEW`. Đây là analysis draft cần con người duyệt, không phải output đã được phê duyệt. Danh sách run chỉ trả `READY`, có artifact mà client đọc được, sắp xếp mới nhất trước; chọn run mới nhất có `artifacts.analysisJson` và lưu `runId`, `schemaVersion`, `provenance`.

## 9. Rate limit, lỗi và cách xử lý

Rate limit hiện tại là 120 request/phút theo cặp client và IP. Bộ đếm nằm trong memory của từng backend process; nhiều instance có thể có quota riêng. HTTP 429 RATE_LIMITED trả header `Retry-After` (giây còn lại trong cửa sổ). Tôn trọng header này hoặc dùng exponential backoff có jitter.

| HTTP | Code | Nguyên nhân / cách xử lý |
|---:|---|---|
| 400 | INVALID_REPOSITORY_QUERY | Query Work sai kiểu/giới hạn hoặc có field lạ. |
| 400 | INVALID_TAXONOMY_QUERY / INVALID_ARTIFACT_QUERY | Query taxonomy/artifact không hợp lệ. |
| 400 | INVALID_TAXONOMY_ID / INVALID_OPENALEX_ID | ID sai định dạng hoặc không phải Work ID. |
| 400 | INVALID_CURSOR | Cursor sai hoặc thuộc filter khác; dùng cursor mới cùng query. |
| 400 | INVALID_METADATA_FORMAT | Chỉ nhận json, ris, bibtex. |
| 400 | INVALID_LIMIT | Analysis limit phải là số nguyên 1–100. |
| 400 | INVALID_ARTIFACT_TYPE | Chỉ nhận analysis-json, fulltext-markdown, source-pdf. |
| 400 | INVALID_SCHEMA_VERSION | `schemaVersion` sai định dạng (chỉ chữ, số, `.`, `_`, `-`, tối đa 64 ký tự). |
| 404 | ANALYSIS_SCHEMA_NOT_FOUND | Schema version chưa đăng ký trong `/analysis-schemas`. |
| 401 | UNAUTHORIZED | Key thiếu/sai, client inactive hoặc key cũ đã rotate. |
| 403 | REPOSITORY_SCOPE_DENIED | Client thiếu scope cần thiết. |
| 404 | WORK_NOT_FOUND | Work không có hoặc client không được xem. |
| 404 | TAXONOMY_NODE_NOT_FOUND | Node không có trong taxonomy snapshot. |
| 404 | ARTIFACT_NOT_FOUND | Artifact không có, chưa READY hoặc bị giới hạn quyền. |
| 404 | ANALYSIS_RUN_NOT_FOUND | Run không có, chưa READY hoặc không có artifact client đọc được. |
| 429 | RATE_LIMITED | Vượt giới hạn request; đọc header Retry-After trước khi gọi lại. |
| 500 | INTERNAL_SERVER_ERROR | Lỗi server bất ngờ; retry có giới hạn và báo vận hành nếu tái diễn. |

Dùng HTTPS, lưu key trong secret manager, không log header. Cấp scope/project tối thiểu. Bản quyền và điều kiện chia sẻ PDF/full text/analysis do đơn vị quản lý kho và chính sách dữ liệu quyết định. API không tìm PDF thay thế nếu Work không có PDF trong repository.

### Các giới hạn chưa được biểu diễn bằng API

- Metadata có `journalIssn` nhưng chưa có OpenAlex journal/source ID hoặc endpoint danh mục journal. `journalIssn` là filter chính xác; `journal` vẫn là tìm chuỗi con. Work thiếu ISSN chỉ tìm được theo tên và có thể trùng tên/viết tắt.
- Schema analysis v1 được phục vụ nhưng payload argumentation bên trong được để mở; API chưa định nghĩa ý nghĩa đầy đủ của từng rhetorical label, metric, offset hay source reference.
- Checksum SHA-256 xác minh nội dung tại thời điểm tải. API không cam kết artifact ID/version bất biến hoặc thời hạn lưu trữ; registry có thể cập nhật record cùng ID. Đối tác nên lưu manifest, checksum và bản sao được phép sử dụng.
- Hành vi hiện tại của việc lưu artifact (mô tả, không phải cam kết): `artifactId` do hệ thống sinh và ổn định cho một lần xử lý; `version` tăng theo từng `kind` của Work; file Markdown/TEI/structured sections của worker được upload với `overwrite: false`; chưa có mã nguồn nào xóa artifact đã publish. Cam kết bất biến và thời hạn lưu thuộc quyết định chính sách dữ liệu.
- Quyền truy cập API là quyền kỹ thuật, không phải license. API không trả chính sách bản quyền, gửi nội dung cho model/provider, trích dẫn/xuất, retention hoặc thông báo thu hồi quyền; cần xác nhận riêng với đơn vị quản lý kho.
- Cursor không hết hạn nhưng không khóa snapshot; thay đổi dữ liệu giữa các trang có thể ảnh hưởng kết quả. Run và artifact list chưa có cursor; artifact list xét tối đa 500 artifact mới nhất. Download có timeout upstream 60 giây, chưa có giới hạn dung lượng riêng của API.

## 10. Luồng client mẫu

1. Global Admin tạo client, cấp scope/project vừa đủ và lưu key ngay.
2. Gọi GET /works để tìm; lưu workId, identifiers, updatedAt và dùng nextCursor khi còn trang.
3. Gọi GET /works/:workId hoặc /metadata?format=json để đồng bộ metadata canonical/provenance.
4. Đọc availability hoặc liệt kê artifacts để biết file nào có sẵn.
5. Tải file từ API SLR với X-API-Key; kiểm tra status, content type, kích thước và checksum nếu có.
6. Nếu cần kết quả analysis, liệt kê run, kiểm tra reviewStatus/schemaVersion và tải artifact mong muốn.
7. Xử lý 401/403/404/429 theo bảng; không polling dồn dập.

Ví dụ JavaScript:

~~~js
const base = 'https://<slr-api-host>/api/public/v1/repository';
const apiKey = process.env.SLR_REPOSITORY_API_KEY;
const url = base + '/works?doi=' + encodeURIComponent('10.1234/example');

const response = await fetch(url, {
  headers: { 'X-API-Key': apiKey }
});

if (!response.ok) {
  const error = await response.json().catch(() => null);
  throw new Error(response.status + ' ' + (error?.error?.code || 'REQUEST_FAILED'));
}

const payload = await response.json();
const works = payload.data.items;
~~~

Trong production cần timeout, retry có giới hạn cho lỗi tạm thời, backoff cho 429/5xx, và không ghi API key vào log.

## 11. Quản lý client và mã nguồn liên quan

Quản lý client bằng **Admin → Repository API**: tạo client, lưu key một lần, kiểm tra bằng GET /works; khi lộ/mất key thì rotate và cập nhật secret ở hệ thống đối tác. Các route quản trị client dùng Firebase authentication và quyền Global Admin, tách biệt với public API.

Implementation tham chiếu (tính từ thư mục slr-be):
- Mount API: src/routes.ts.
- Public endpoints/headers: src/modules/repository-api/repository-api.routes.ts.
- Query schema và enum: src/modules/repository-api/repository-api.schemas.ts.
- API key/scope/rate limit: src/modules/repository-api/repository-api.auth.ts.
- Access policy: src/modules/repository-api/repository-api.access.ts.
- Search, cursor, export, analysis lookup, download streaming: src/modules/repository-api/repository-api.service.ts.
- Admin client lifecycle: src/modules/repository-api/repository-api.admin.routes.ts.
- Work/Artifact types: src/modules/research-repository/repository.types.ts.
- OpenAPI snapshot: src/config/generated-openapi.json.
- Contract bổ trợ: [PUBLIC_RESEARCH_REPOSITORY_API.md](./PUBLIC_RESEARCH_REPOSITORY_API.md).

Nếu mô tả lệch với implementation, route/schema đang chạy là căn cứ để sửa tài liệu.
