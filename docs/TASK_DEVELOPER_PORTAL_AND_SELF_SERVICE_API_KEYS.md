# Task Brief: Developer API Docs và tự quản lý API Key

**Loại task:** Feature xuyên backend/frontend
**Ưu tiên đề xuất:** High
**Trạng thái:** Draft để giao nhóm
**Người nhận:** Backend, Frontend, QA

## 1. Bối cảnh đã xác minh

- Backend đang cung cấp Repository API dưới `/api/public/v1/repository` và trang tài liệu tương tác tại `/repository-api-docs`; OpenAPI JSON được phục vụ tại `/repository-api-docs.json`.
- Request từ đối tác xác thực bằng `X-API-Key`. Các scope hiện có: `repository:read`, `repository:write`, `project:read`, `project:write`, `analysis:read`, `analysis:write`, `artifacts:download`.
- API key hiện được lưu trong Firestore collection `repositoryApiClients`. Backend chỉ lưu SHA-256 hash và `keyPrefix`; key nguyên bản chỉ trả về một lần khi tạo hoặc rotate.
- Tạo/list/sửa/rotate key hiện nằm ở `/api/admin/repository-api-clients` và bị giới hạn bởi `requireAuth` + `requireGlobalAdmin`. Người dùng thường chưa có luồng tự tạo hoặc thu hồi key.
- Docs API hiện có form thử request và nhận `X-API-Key`. Contract chính nằm trong `src/config/repository-openapi.ts`, `scripts/generate-openapi.ts`, `src/config/generated-openapi.json` và `docs/PUBLIC_RESEARCH_REPOSITORY_API.md`.

## 2. Mục tiêu

Tạo trải nghiệm Developer API trong sản phẩm để:

1. Người dùng và đối tác hiểu được API có sẵn, cách xác thực, scope, giới hạn, phân trang, lỗi và ví dụ tích hợp.
2. Người dùng đã đăng nhập tự tạo và quản lý API key của chính họ mà không cần Global Admin.
3. Người dùng dùng key đó thử API ngay trong tài liệu tương tác.
4. Quyền của key luôn bị giới hạn theo quyền của chủ sở hữu và dữ liệu được phép truy cập.

## 3. Đề xuất trải nghiệm

### Developer Docs

- Giữ một trang docs có thể mở khi chưa đăng nhập; cho phép đọc tài liệu và xem ví dụ công khai.
- Tái sử dụng `/repository-api-docs` và OpenAPI hiện có; không tạo một contract độc lập có thể lệch với backend.
- Bố cục đề xuất:
  - **Quickstart:** tạo key, gửi request đầu tiên.
  - **Authentication:** `X-API-Key`, scope và nguyên tắc giữ bí mật.
  - **API Reference:** nhóm endpoint theo Repository, Journals, Taxonomy, Analysis, Artifacts và Import.
  - **Guides:** pagination/cursor, lọc dữ liệu, xử lý lỗi, retry/rate limit.
  - **Examples:** cURL, JavaScript/TypeScript và Python.
- Giữ chức năng Try it out. Nếu chưa có key, CTA dẫn người dùng đăng nhập hoặc tạo key; không báo lỗi fetch chung chung.
- Hiển thị base URL theo môi trường đang chạy; không để host cũ hoặc giá trị `sessionStorage` làm request đi nhầm server.

### API Key Management

Thêm khu vực **Account/Settings → API Keys** (tên route cụ thể theo frontend hiện có):

- Tạo key bằng tên dễ nhận biết; chọn scope và project được phép.
- Sau khi tạo hoặc rotate, hiện secret đầy đủ đúng một lần, kèm Copy và hướng dẫn lưu an toàn.
- Danh sách chỉ hiện metadata: tên, prefix, scopes, projects, trạng thái, ngày tạo/cập nhật và lần sử dụng gần nhất nếu có tracking.
- Cho phép đổi tên, thu hồi và rotate. Thu hồi phải vô hiệu hóa key cũ; rotate phải vô hiệu hóa key cũ trước khi trả secret mới.
- Không thể xem lại secret đầy đủ sau khi đóng màn hình.

## 4. Backend scope

### Endpoint đề xuất

Các endpoint dưới đây dùng Firebase ID token qua middleware đăng nhập hiện tại; chúng không dùng API key để quản lý API key.

| Method | Path đề xuất | Mục đích |
|---|---|---|
| `GET` | `/api/me/repository-api-keys` | Liệt kê metadata các key của user hiện tại |
| `POST` | `/api/me/repository-api-keys` | Tạo key; trả secret đầy đủ một lần |
| `PATCH` | `/api/me/repository-api-keys/:keyId` | Đổi tên và cập nhật quyền trong giới hạn cho phép |
| `POST` | `/api/me/repository-api-keys/:keyId/rotate` | Rotate key và trả secret mới một lần |
| `DELETE` | `/api/me/repository-api-keys/:keyId` | Thu hồi key (soft revoke bằng `isActive=false`) |

Response giữ envelope nhất quán của backend. Ví dụ metadata list không được chứa `apiKey` hoặc `apiKeyHash`; phản hồi tạo/rotate có thể gồm `{ key: <metadata>, secret: <one-time-value> }`.

### Model và quyền sở hữu

- Mở rộng record hiện tại bằng `ownerUid`/`ownerType` hoặc trường tương đương; mọi thao tác self-service phải truy vấn và kiểm tra quyền sở hữu phía server.
- Không nhận `ownerUid`, `createdBy` hoặc quyền admin từ request body. Backend lấy UID từ `req.user`.
- Dùng key ID ngẫu nhiên/ổn định, tránh yêu cầu người dùng tự chọn `clientId` toàn cục và tránh trùng ID giữa các tài khoản.
- Giữ nguyên khả năng tương thích của key do Admin tạo; các route Admin hiện tại tiếp tục dành cho Global Admin.
- Lưu hash, prefix, scopes, allowed project IDs, active state, timestamps và actor audit fields; tuyệt đối không ghi raw key vào log hoặc trả lại trong list.
- Áp hạn mức số key trên mỗi user (đề xuất MVP: 10 key active); kiểm tra input và chống tạo key hàng loạt.

### Scope và project access

- Hiển thị mô tả scope dựa trên API contract; chỉ cho người dùng chọn scope thực sự cần thiết.
- **Đề xuất MVP:** bật mặc định scope đọc; `artifacts:download` là tùy chọn tường minh. Không cho self-service cấp `repository:write`, `project:write` hoặc `analysis:write` cho đến khi có yêu cầu sản phẩm, kiểm soát abuse và audit phù hợp.
- Không cho self-service gán wildcard `allowedProjectIds: ["*"]`.
- Nếu hỗ trợ project-scoped data, project picker chỉ trả project mà user đang có quyền. Khi membership/quyền bị thu hồi, API key không được tiếp tục truy cập project đó. Backend cần enforce membership hiện thời hoặc đồng bộ/revoke quyền key khi quyền thành viên thay đổi; không chỉ tin danh sách project cũ trong key.
- Chốt rõ trước khi code: key chỉ được dùng cho tài nguyên SYSTEM_WIDE hay có hỗ trợ project-scoped resources trong MVP. Mặc định an toàn nếu chưa chốt là chỉ cho SYSTEM_WIDE.

## 5. Frontend scope

- Tạo trang quản lý key trong vùng tài khoản đã đăng nhập, tái sử dụng design system và auth hiện tại.
- Tạo/rotate có màn hình xác nhận và trạng thái loading/error/success rõ ràng.
- Secret one-time có Copy, cảnh báo chỉ xem được một lần và nút xác nhận đã lưu.
- Khi rời màn hình/đăng xuất, xóa secret đang hiển thị. Không lưu secret vào localStorage; Try it out chỉ giữ key trong bộ nhớ trang hoặc session tạm thời có nút xóa rõ ràng.
- Bảng key hỗ trợ trạng thái rỗng, loading, lỗi API, responsive và thao tác thu hồi/rotate bằng bàn phím.
- Try it out dùng đúng API base URL và hiển thị status code, request ID, body lỗi trả về. Nếu không kết nối được, thông báo URL/CORS cần kiểm tra.

## 6. Bảo mật và vận hành

- Tách rõ người dùng đăng nhập để quản lý key với API client key dùng gọi public API.
- Kiểm tra ownership ở mọi GET/PATCH/rotate/DELETE; đo thử truy cập chéo key giữa hai user.
- Raw key chỉ trả một lần khi create/rotate; hash bằng SHA-256 như cơ chế hiện tại; không log header `X-API-Key`.
- Invalidate cache xác thực key khi rotate/thu hồi/cập nhật scope. Thu hồi cần có hiệu lực nhanh; xác nhận TTL/cache hiện tại được tính đến.
- Ghi audit cho create, scope change, rotate, revoke: actor UID, key ID, thời điểm và thay đổi metadata; không ghi secret.
- Tài liệu nêu rate limit hiện tại (120 request/phút theo client + IP), mã 401/403/429, `Retry-After`, cursor và nguyên tắc retry. Nếu giới hạn thay đổi, cập nhật docs từ contract chung.
- Không thay đổi business logic/API dữ liệu hiện tại ngoài phần cần thiết để gắn owner và enforce quyền.

## 7. Chia việc đề xuất

### Backend

1. Thiết kế schema/API key record tương thích với Admin-managed keys và thêm `ownerUid`.
2. Thêm self-service CRUD, rotate, revoke; enforce ownership, scope allowlist, project permissions và quota.
3. Bổ sung invalidation cache, audit và OpenAPI cho endpoint quản lý key.
4. Giữ behavior của public API; xác minh request bằng user key vẫn qua `X-API-Key` và scope như trước.

### Frontend

1. Thêm trang Docs/Guides dùng OpenAPI hiện tại.
2. Thêm trang API Keys trong account settings và toàn bộ lifecycle create/list/update/rotate/revoke.
3. Nối CTA đăng nhập/tạo key từ Try it out; hỗ trợ nhập key và xóa key khỏi phiên docs.
4. Thiết kế success/error/empty/loading states và responsive.

### QA

1. Test ownership isolation: user A không thể xem, đổi, rotate hoặc revoke key user B.
2. Test key secret chỉ trả một lần, không xuất hiện trong list/log/error.
3. Test scopes, project membership, quyền bị thu hồi, key inactive, cache invalidation, rate limit.
4. Test docs Try it out với key hợp lệ, thiếu key, sai key, thiếu scope và lỗi CORS/base URL.
5. Test ví dụ cURL/JS/Python khớp request/response thực tế.

## 8. Acceptance criteria

1. Người chưa đăng nhập đọc docs được; thao tác tạo key yêu cầu đăng nhập.
2. User thường tự tạo key, thấy secret đúng một lần, rồi dùng key gọi API qua `X-API-Key`.
3. User chỉ thấy và quản lý key do chính mình sở hữu.
4. User có thể rotate và thu hồi key; key cũ không tiếp tục hoạt động sau thao tác thành công.
5. Public API từ chối scope thiếu bằng 403; key sai/thu hồi trả 401; không rò thông tin key.
6. Quyền project không vượt quá quyền hiện thời của chủ key; không tự cấp wildcard cho user thường.
7. Docs lấy contract từ OpenAPI backend, có hướng dẫn auth, scope, pagination, lỗi/rate limit và code sample chạy được.
8. Try it out dùng đúng API base URL, hiển thị response HTTP thực tế và hướng dẫn khắc phục lỗi kết nối.
9. API key Admin hiện hữu tiếp tục hoạt động; admin routes vẫn bị giới hạn Global Admin.
10. Typecheck/build và bộ test liên quan đạt; API contract/docs được cập nhật cùng implementation.

## 9. Ngoài phạm vi MVP

- OAuth2, SDK chính thức, webhook, billing/quota theo gói.
- Thay thế Firebase Auth hoặc thay toàn bộ cơ chế public API key.
- Cấp quyền write rộng cho user thường trước khi có phê duyệt policy.
- Thiết kế lại các trang sản phẩm không liên quan Developer Docs/API Keys.

## 10. Câu hỏi cần PO/Tech Lead chốt khi nhận task

1. MVP cho user key truy cập SYSTEM_WIDE hay cả project mà user là thành viên? **Đề xuất:** chỉ SYSTEM_WIDE nếu chưa hoàn tất kiểm tra membership động.
2. Có cho phép scope ghi không? **Đề xuất:** chưa cho ở MVP; mở theo scope riêng sau khi có audit/abuse controls.
3. Hạn key: không hết hạn mặc định và cho rotate/revoke, hay bắt buộc chọn ngày hết hạn? **Đề xuất MVP:** không hết hạn tự động, nhưng hiển thị ngày tạo và hỗ trợ thu hồi/rotate ngay.
4. Trang Docs hiện tại sẽ được mở rộng tại `/repository-api-docs` hay tích hợp vào một khu Developer mới? **Đề xuất:** giữ route docs hiện tại và thêm mục quản lý key trong account settings để giảm trùng lặp.

## 11. Điểm bắt đầu trong codebase

- Public API routes/auth: `src/modules/repository-api/repository-api.routes.ts`, `repository-api.auth.ts`.
- Admin key management: `src/modules/repository-api/repository-api.admin.routes.ts`, route mount tại `src/routes.ts`.
- API docs portal/OpenAPI: `src/config/repository-api-docs-portal.ts`, `src/config/repository-openapi.ts`, `scripts/generate-openapi.ts`.
- API contract hiện có: `docs/PUBLIC_RESEARCH_REPOSITORY_API.md`.

