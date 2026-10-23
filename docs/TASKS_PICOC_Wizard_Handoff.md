# TASK HANDOFF — Module PICOC trong Phase 0 — Trạng thái thực hiện

| Thuộc tính | Nội dung |
|---|---|
| Tài liệu gốc | `TASKS_PICOC_Wizard_Handoff.md` v2 (15/10/2026) — bản này ghi lại trạng thái thực hiện và câu trả lời Q1–Q8 |
| Ngày cập nhật | 15/10/2026 |
| Repo | `slr-be` (Express + TypeScript + Firestore), `slr-fe` (React 19 + Vite + Tailwind) |
| Trạng thái | P0 đã code xong và có test; xem mục 4 cho các điểm còn mở |

---

## 1. Câu trả lời Q1–Q8

| ID | Câu trả lời | Nguồn |
|---|---|---|
| Q1 | BE: Node.js/Express + TypeScript, Firestore (firebase-admin). FE: React 19 + Vite + Tailwind + React Query. PICO cũ lưu dạng chuỗi trong `projects/{id}/aiSetup/details.picoc` và mảng trong `projects/{id}/protocol/main.pico`. Module mới lưu riêng ở `projects/{id}/picocWizard/state` (không sửa writer cũ). | Đọc từ code |
| Q2 | Dùng cấu hình AI hiện có: `AI_PROVIDER` (gemini mặc định; openai/groq/openrouter qua API tương thích OpenAI), `AI_API_KEY`, `AI_MODEL`, timeout `AI_SUGGESTION_TIMEOUT_MS`. Chưa có giới hạn chi phí riêng cho LLM. | Người bàn giao |
| Q3 | G1 thiếu chủ đề → Blocked; G2 thiếu P/I/O/Context → **Blocked**; G4, G6 → Needs Review; G7 luôn Not Run. Gate nào cũng vẫn cho lưu Draft. Chưa có luồng approve/override trong module này. | Người bàn giao |
| Q4 | Cho phép bỏ qua PICOC: bước "PICOC Scope" không khoá các bước khác, làm sau và tiếp tục đúng bước cũ. | Người bàn giao |
| Q5 | "Không chắc" chỉ đánh dấu (`status = unsure`), không tính là lựa chọn hợp lệ, hiện Needs Review ở G2. | Người bàn giao |
| Q6 | Để phase sau (RQ có PRD Research Question Builder riêng). T-14 không làm lần này. | Người bàn giao |
| Q7 | UI tiếng Anh theo FE hiện tại; gợi ý AI dùng canonical term tiếng Anh. **Mặc định do người nhận chọn — cần xác nhận.** | Người nhận |
| Q8 | Một OpenAlex key dùng chung, chỉ ở server (`OPENALEX_API_KEY`); nhóm vận hành/backend sở hữu (quyết định F-18). | Code + decision log T-04 |

---

## 2. Trạng thái task

| Task | Pri | Trạng thái | Branch | Ghi chú |
|---|---|---|---|---|
| T-01 Data model | P0 | ✅ | BE `thuy/feat/picoc-wizard-t01-state-persistence` | Item có `label, synonyms, origin, status, needsReview, selectedBy, selectedAt`; lĩnh vực + `classifierVersion`; `reviewType`; `status: draft`. Dự án cũ được khởi tạo từ PICO cũ, dữ liệu lỗi → nháp trống. |
| T-02 Gắn vào Phase 0 | P0 | ✅ | FE `thuy/feat/picoc-wizard-ui` | Bước "PICOC Scope" đầu tiên (mặc định sau khi tạo dự án), resume theo `currentStep`, sửa lại được từ trang chi tiết. |
| T-03 OpenAlex client | P0 | ✅ (đã merge trước đó) | — | |
| T-04 Xác nhận lĩnh vực | P0 | ✅ BE+FE | BE `thuy/feat/picoc-wizard-t04-field-confirmation` (8995306), FE `main` | Làm bởi luồng khác; wizard dùng `/classify` và `/taxonomy` của bản này. |
| T-05 Cache danh mục | P1 | ✅ | BE `thuy/feat/picoc-wizard-t05-taxonomy-cache` | Domain/field 30 ngày, subfield/topic 7 ngày; `npm run refresh:openalex-taxonomy`. |
| T-06 Recommendation service | P0 | ✅ | BE `thuy/feat/picoc-wizard-t06-ai-suggestions` | `POST /picoc-wizard/suggestions`. |
| T-07 Fallback | P0 | ✅ | BE t06 + FE | Keyword OpenAlex + nút thử lại. |
| T-08 Tính lại không phá huỷ | P0 | ✅ | BE t06 + FE | `selectionsToReview` → cờ "Needs review", không xoá. |
| T-09 Màn chọn thành phần | P0 | ✅ | FE | |
| T-10 Comparison / N/A | P0 | ✅ | BE t01 + FE | |
| T-11 Live Canvas | P0 | ✅ | FE | |
| T-12 Quality Gate | P0 + P1 | ✅ (G1–G7) | BE t01 + `thuy/feat/picoc-wizard-followups` | G3/G5 do AI kiểm khi bấm nút ở bước Review, chỉ Passed / Needs Review / Not Run; sửa PICOC thì quay về Not Run. |
| T-13 Lưu + Decision Log | P0 | ✅ | BE t01 | Autosave, `expectedRevision` → 409 khi xung đột. |
| T-14 Bản nháp phụ trợ | P1 | ⏭ Không làm (Q6) | — | |
| T-15 Export/Import | P1 | ✅ | BE `thuy/feat/picoc-wizard-t15-export` | |
| T-16 Cấu hình & giám sát | P0 | ✅ | BE `thuy/feat/picoc-wizard-t16-monitoring` | Đếm request OpenAlex/ngày, cảnh báo budget, TTL/timeout qua env. |
| T-17 Analytics | P1 | ✅ | BE `thuy/feat/picoc-wizard-t17-analytics` + FE | Lưu vào Firestore, schema đóng, không có user ID/nội dung nghiên cứu. |

Thứ tự merge BE (các branch chồng lên nhau): t04 → t01 → t06 → t16 → t15 → t05 → t17.

---

## 3. Kiểm thử bắt buộc (mục 7)

| # | Kịch bản | Kết quả | Bằng chứng |
|---|---|---|---|
| 1 | OpenAlex trả lĩnh vực, user xác nhận | ✅ | BE `openalex-taxonomy.service.test.ts`; FE `FieldStep.test.tsx` (scenario 1) |
| 2 | Chủ đề ngắn → topics rỗng, hướng dẫn, tự chọn | ✅ | BE `openalex-text.schemas.test.ts`; FE `FieldStep.test.tsx` (scenario 2) |
| 3 | OpenAlex timeout → tự chọn lĩnh vực | ✅ | BE `openalex-taxonomy.service.test.ts` (504); FE `FieldStep.test.tsx` (scenario 3) |
| 4 | 5–8 gợi ý kèm lý do và nhãn nguồn | ✅ | BE `picoc-suggestion.test.ts`; FE `ComponentStep.test.tsx` |
| 5 | Intermittent Connectivity → Intervention có gợi ý liên quan | ✅ | Prompt kiểm tra trong `picoc-suggestion.test.ts`. Chạy thật (gemini-3.5-flash, 15/10): 3/6 gợi ý Intervention liên quan, vd. "Staleness-aware aggregation — directly addresses the intermittent connectivity context…" |
| 6 | Đổi Context không xoá Intervention, đánh dấu cần xem lại | ✅ | FE `ComponentStep.test.tsx`; BE `picoc-suggestion.test.ts` (T-08) |
| 7 | AI lỗi → keyword OpenAlex + tự nhập | ✅ | BE `picoc-suggestion.test.ts`; FE `ComponentStep.test.tsx` |
| 8 | Comparison N/A: Mapping vs Comparative | ✅ | BE `picoc-wizard-state.test.ts` (G6); FE `ComponentStep.test.tsx` |
| 9 | Thuật ngữ tự thêm `origin=user`, không nhãn kiểm chứng | ✅ | FE `picocDraft.test.ts`; BE `picoc-wizard-state.test.ts` |
| 10 | Search Feasibility luôn Not Run | ✅ | BE `picoc-wizard-state.test.ts` |
| 11 | Thoát giữa chừng, mở lại → đúng bước, đủ lựa chọn | ✅ | BE `picoc-wizard-state.test.ts`; FE `PicocWizard.test.tsx` |
| 12 | Cùng chủ đề 2 lần → lần 2 dùng cache | ✅ | BE `openalex-text.service.test.ts` |
| 13 | Không sinh tên bài báo/DOI (≥ 20 lượt) | ⚠️ Một phần | Bộ lọc kiểm tra 20 mẫu giả lập trong `picoc-suggestion.test.ts`. Chạy thật: mới được 4/20 lượt (27 gợi ý thô, 0 trích dẫn/DOI) thì hết quota free tier. Cần chạy lại đủ 20 lượt. |

---

## 4. Điểm còn mở

- **Model Gemini đã cấu hình bị gỡ:** `AI_MODEL=gemini-1.5-flash` (và cả `gemini-2.5-flash`) trả 404 với key hiện tại, nên mọi tính năng AI (kể cả AI screening cũ) đang rơi vào fallback. Mặc định trong code đã đổi sang `gemini-3.5-flash`; cần sửa `.env` thật.
- **Quota AI:** key hiện tại là free tier, 20 request/ngày/model. Một lượt wizard dùng khoảng 5–10 request, nên cần key trả phí trước khi dùng thật. Kịch bản 13 cần chạy lại đủ 20 lượt khi có quota (`npx tsx src/scripts/check-picoc-suggestions-live.ts`).
- **Hai bản T-04 ở BE:** `main` đang chứa bản cũ (commit "dome"), còn bản chính thức là branch `t04-field-confirmation` (8995306). FE `main` gọi `/confirmation`, endpoint chỉ có ở bản t04. Cần merge t04 rồi các branch phía trên.
- **Commit rác:** `origin/thuy/feat/picoc-wizard-t04-field-confirmation` có commit "Create inuse.14536.lock" (file `state/inuse.14536.lock`). Không nên merge commit này.
- **Hai giao diện xác nhận lĩnh vực ở FE:** `PicocFieldConfirmation` (T-04, trong bước Review Protocol, không lưu) và bước Field của wizard (lưu vào PICOC). Nên giữ một.
- **Snapshot title/abstract:** hiện không lưu (BE bỏ `inputSnapshot` trước khi ghi) cho tới khi chính sách retention được duyệt. Khi được duyệt, chỉ cần bỏ bước lọc trong `picoc-wizard-state.service.ts`.
- **Q7** cần người bàn giao xác nhận.
- **Đồng bộ cho các phase sau:** mỗi lần lưu, các thuật ngữ đã chọn được ghi (merge) vào `protocol/main.pico` và `aiSetup/details.picoc`. Nếu ai đó sửa PICO bằng form cũ sau đó, wizard không tự cập nhật theo.
- **TTL Firestore:** `picocWizardConsents`, `openalexTextCache`, `openalexTaxonomyCache` tự xoá theo `expiresAt` sau khi chạy `firebase deploy --only firestore:indexes`.
- **Chưa làm từ decision log T-04:** idempotency key 24 giờ (P-08). P-03 (xoá nháp sau 30 ngày) áp dụng cho nháp xác nhận lĩnh vực của T-04, không áp dụng cho PICOC đã lưu của dự án.
