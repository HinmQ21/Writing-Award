# IELTS Writing scoring — implementation v1.1

## Chạy và sử dụng

1. Cài dependencies: `npm install`.
2. Đặt `GEMINI_API_KEY` trong `.env` ở root. Khóa chỉ được đọc trong server, không đặt tiền tố `VITE_`. `.env` nằm trong `.gitignore`.
3. Chạy `npm run dev`, mở `http://localhost:5173/#scoring` và chọn **Chấm bài IELTS**. Sau khi thay `.env`, khởi động lại dev server.

Có thể mở bài từ Nhật ký rồi chọn **Chấm bài viết này**, hoặc lấy nháp từ góc luyện viết. Cần bổ sung đề gốc. Chấm bài không thay đổi mảnh thưởng hay chuỗi ngày. Bản nháp đề/bài được giữ trong sessionStorage của tab; ảnh và kết quả chỉ ở bộ nhớ của trang. Không triển khai tài khoản hay lịch sử chấm riêng. Tải JSON trước khi rời trang nếu muốn giữ kết quả.

Ở màn hình chấm, **Chọn bài từ nhật ký** cho phép tìm theo tiêu đề/nội dung và lọc Task 1/2. Chọn bài giữ nguyên nhật ký, thay nội dung trong form và xóa đề/ảnh cũ để tránh chấm nhầm. Nhật ký cũng có nút **Chấm bài** riêng trên từng dòng. Home có lựa chọn **Nhận đánh giá IELTS cho bài này**: lưu bài/nhận phần thưởng trước, bấm **Tiếp tục chấm bài** để bổ sung đầy đủ đề gốc, loại bài, dạng đề và ảnh nếu cần. Không tự gọi AI khi tick checkbox hoặc lưu bài. Các menu loại bài/dạng đề hỗ trợ phím mũi tên, Home/End, Enter và Escape, có selected state và giao diện sáng/tối.

UI dùng `impeccable` và `ui-ux-pro-max`, kế thừa ivory/lavender/Capy, Nunito/Nunito Sans và semantic token hiện tại. Desktop đặt bài gốc cạnh nhận xét; mobile ưu tiên kết quả sau khi chấm. Tab tiêu chí hỗ trợ phím mũi tên/Home/End; bấm trích dẫn để tô sáng đúng đoạn trong bài gốc. Nội dung gửi tới Gemini được thông báo ngay cạnh nút chấm; band luôn là ước lượng.

## API

### Correction review (v2.0 parallel diagnostics)

`POST /api/corrections` accepts the same original `ScoringInput` as `/api/score`. It runs independently and **in parallel** with `/api/score` when the user clicks **Score IELTS essay** (and can also be stopped or retried individually inside **Corrections & next steps**); it never accepts or changes a band. It uses the existing origin/body/content-type protections, 55-second deadline and streaming envelope in Netlify. A failure or stop in the correction review keeps the visible band assessment and original essay intact.

Two specialized diagnostic passes run in parallel (`language-diagnostics` for grammar/vocabulary/spelling/punctuation and `discourse-diagnostics` for organisation/development/task fulfilment), proposing up to 12 focused errors/improvements with source IDs, learning priority, one primary criterion, explanation, qualitative impact and revision action. A second critical **blind verification** pass receives the candidate findings WITHOUT the detector's original `explanation` or `impact` (to reduce confirmation bias) and confirms, downgrades or omits each item against the full original essay. Code resolves exact excerpts/offsets from the original, validates taxonomy/confidence and rejects unsafe anchors, duplicate findings, no-op rewrites and numerical band penalties. Unverified findings produce a partial-review notice. No text is changed automatically, and suggestions are not a rewritten essay. Whole-essay omissions have no fabricated highlight. Original scores and rubric are unchanged. See [research, source references and acceptance rules](ielts-corrections-research.md).

Optional `GEMINI_FEEDBACK_MODEL` selects the diagnostic/verifier model; otherwise it follows the configured examiner (then analyzer/default Flash-Lite). The configured fallback chain (`GLM` then `GEMINI_EXAMINER_FALLBACK_MODEL`) handles HTTP 429/503 or transient upstream failures. A nonempty review normally makes three calls (two parallel detectors + one blind verifier); a clean empty review makes two. `review_model`, `review_version`, original essay hash and timestamps provide provenance. Server correction logs contain metadata/counts/hash, not the full essay or proposed correction text. The review is included in the downloaded assessment JSON once available and stays in memory.

### Assessment

`GET /api/score` trả `{ "configured": true|false }`, không trả khóa.

`POST /api/score`, `Content-Type: application/json`:

```json
{
  "task_type": "academic_task_2",
  "question_category": "auto",
  "question": "<full writing prompt>",
  "essay": "<original candidate text>",
  "task_image": null,
  "rubric_version": "ielts_official_v1"
}
```

- 4 task type và 14 category theo tài liệu thiết kế. General Task 1 dùng `question_category: null` (`auto` cũng được chuẩn hóa thành null).
- Ảnh Academic Task 1: `{ "mime_type": "image/png", "data": "<base64 without data URL prefix>" }`. PNG/JPEG/WebP tối đa 2 MiB, kiểm tra chữ ký tệp tại server. Không tải ảnh từ URL bên ngoài.
- Đề tối đa 12.000 ký tự, bài tối đa 100.000 ký tự, toàn bộ request tối đa 3 MiB. Thiếu nội dung, task/category/rubric sai trả 400 trước AI call.
- Kết quả có đầy đủ trường trong v1.1, thêm phân tích đề, yêu cầu đề, ngữ cảnh thiếu, model phân tích, `prompt_version`, `request_id`, `scored_at`, `rounding_rule`.
- `criteria` là null nếu cả kết quả chưa vượt qua kiểm tra cấu trúc/bằng chứng. Nếu chỉ một tiêu chí chưa đủ ngữ cảnh, giữ đủ 4 tiêu chí, `band: null` tại tiêu chí đó. Không xuất band tổng cho `partial`, `needs_input`, `review_required`.
- Thiếu ảnh Academic Task 1 luôn vô hiệu hóa Task Achievement và band tổng, kể cả khi model trả band đầy đủ.
- HTTP: 400 dữ liệu lỗi, 403 origin khác, 405 sai method, 413 quá lớn, 415 sai content type, 429 hết hạn mức, 502 lỗi upstream/JSON, 503 chưa cấu hình, 504 quá thời gian. Không trả raw upstream response hoặc khóa trong lỗi.

## Pipeline và rubric

1. Code kiểm tra input và đếm từ theo cùng quy tắc Unicode với góc luyện viết. Không chặn bài thiếu 150/250 từ và không trừ band tự động.
2. `task-parser` (`ANALYZER_PROMPT`, `thinkingLevel: 'low'`) phân tích đề + category/checklist; với Academic Task 1 có ảnh, trích xuất thêm `visual_facts` trực tiếp từ hình (không bịa số liệu). Category hint không được xem là ground truth.
3. Hai nhánh chấm độc lập chạy **song song** (`thinkingLevel: 'medium'`): **Content & Discourse** (`TA/TR` + `CC`) và **Language** (`LR` + `GRA`), mỗi nhánh chỉ nhận đúng official May 2023 band descriptors cho các tiêu chí mình phụ trách để tránh halo effect chéo miền. Với Academic Task 1 thiếu ảnh, bỏ qua gọi AI cho `TA` và trả `band: null` một cách tất định.
4. Schema gửi Gemini áp dụng `propertyOrdering` buộc model chọn `evidence_ids` (trích nguyên văn từ bài gốc), viết `reason` và `adjacent_band_decision` (so sánh band liền kề theo nguyên tắc positive-fit trước, không dùng lỗi được phép ở Band N để hạ xuống Band N-1) **trước khi** xuất `band` và `next_band_gap`. AJV kiểm tra JSON Schema, đúng 4 tiêu chí, band 0–9, quote nguyên văn từng ký tự và non-zero band phải có bằng chứng.
5. Chỉ khi có lỗi cứng, mâu thuẫn nội tại, khoảng cách điểm bất thường (`>= 3` band giữa các tiêu chí) hoặc grader tự gắn cờ `needs_review`: Band Adjudicator (`audit`) rà soát và chỉ chấm lại đúng tiêu chí bị gắn cờ tối đa một lần; band còn lại giữ nguyên. Lỗi cứng không thể được audit bỏ qua; nếu còn lỗi trả `review_required`.
6. Code lấy trung bình 4 band, làm tròn gần nhất 0.5, trường hợp nằm giữa làm tròn lên: 6.25 → 6.5, 6.75 → 7.0. Không tính Writing module band Task 1 + Task 2.

Từ `ielts_scoring_v1.2.1_source_evidence` (tiếp tục duy trì ở `ielts_scoring_v2.2_calibrated_rubric`), server tách các đoạn nguyên văn của bài gốc thành danh mục có ID (`s1`, `s2`, ...). Schema nội bộ gửi grader dùng `evidence_ids` giới hạn trong danh mục này; server chuyển từng ID về chính đoạn gốc rồi mới chạy validator như trên. API và frontend vẫn nhận `evidence_quotes[]`; không thay nội dung bài, chuẩn hóa quote gần đúng, chọn band bằng code hoặc bỏ qua validator. ID không tồn tại bị từ chối.

Một lượt chấm thông thường gọi model **3 lần** (`analyze` + 2 nhánh grader song song), chạy đồng thời với `/api/corrections` (3 lần: 2 nhánh detector song song + 1 blind verifier). Chuỗi dự phòng đa tầng (`primary` → `GLM` nếu cấu hình → `GEMINI_*_FALLBACK_MODEL`) xử lý HTTP 429/503 và lỗi kết nối tạm thời trong deadline 55 giây. System instruction tách khỏi dữ liệu đề/bài/ảnh và yêu cầu bỏ qua mọi chỉ dẫn nhúng trong dữ liệu.

Rubric `server/rubrics/ielts-official-v1.json` được trích theo từng ô tiêu chí/band từ bản **Updated May 2023** của [IELTS Writing Band Descriptors](https://ielts.org/cdn/Guides/ielts-writing-band-descriptors.pdf). PDF gốc được giữ ở `server/rubrics/source.pdf`; SHA-256 nằm trong JSON để kiểm tra tính toàn vẹn. Cả Task 1 (Academic + General) và Task 2 có đủ bands 0–9. Model không tự tạo rubric. Khi cập nhật nguồn, tạo rubric version mới và chạy lại benchmark; không thay nội dung âm thầm dưới cùng version.

Model/config mặc định đúng thiết kế. Theo yêu cầu bổ sung của người dùng ngày 2026-11-12, cho phép Flash-Lite chấm trong vai Examiner khi Flash quá tải hoặc được chọn trực tiếp. Cấu hình **phía server**:

```env
GEMINI_ANALYZER_MODEL=gemini-3.5-flash-lite
GEMINI_ANALYZER_FALLBACK_MODEL=gemini-3.1-flash-lite
GEMINI_EXAMINER_MODEL=gemini-3.8-flash
GEMINI_EXAMINER_FALLBACK_MODEL=gemini-3.5-flash-lite
```

Đặt cả ba biến server `GLM53FLASH_URL`, `GLM53FLASH_MODEL_NAME` và `GLM53FLASH_API_KEY` để dùng GLM làm dự phòng cho phân tích, chấm và chữa bài. Khi đủ cấu hình GLM, lựa chọn này được ưu tiên hơn các biến dự phòng Gemini. Backend gửi nguyên ảnh dưới dạng data URL, yêu cầu JSON Schema và kiểm tra kết quả như các lượt Gemini.

HTTP 429/503 kích hoạt model dự phòng đã cấu hình cho từng vai trò. Analyzer dùng model đã chuyển cho audit. Examiner dùng model đã chuyển cho reassess. Mỗi lần thử giữ nguyên input, ảnh và schema. Để trống biến dự phòng để tắt, hoặc chọn một model khác model chính để bật. `analyzer_model` ghi model phân tích đề. `examiner_model` ghi Examiner trả kết quả cuối cùng và `examiner_models_used` liệt kê các Examiner đã trả kết quả trong pipeline. Event `scoring_model_fallback` ghi model nguồn, model đích và HTTP status. Nếu cả hai model của một bước bắt buộc đều quá tải, app trả lỗi và giữ nháp. Độ chính xác của mỗi cấu hình cần được benchmark riêng. Tham khảo [Gemini models](https://ai.google.dev/gemini-api/docs/models), [Structured output](https://ai.google.dev/gemini-api/docs/structured-output) và [GenerateContent API](https://ai.google.dev/api/generate-content).

Log JSON tại server gồm request ID, stage/model/version, kết quả phân tích/chấm và evidence, validation issues, số calls và hash đề/bài/rubric. Không log API key hoặc ảnh; kết quả log có các đoạn trích từ bài, nên cần quản lý quyền truy cập/lưu trữ log phù hợp ở môi trường triển khai.

## Triển khai

Vite plugin trong `server/vite-scoring.ts` phục vụ API khi chạy dev. Production có Netlify Function `netlify/functions/score.ts`, route `/api/score`, Node 22 và JSON rubric được bundle bằng esbuild, theo [Netlify Functions configuration](https://docs.netlify.com/build/functions/configuration/). Khai báo khóa và các biến model/fallback trong environment của Netlify Functions rồi redeploy. `npm run build` chỉ tạo frontend `dist/`; `npm run preview` hay một static host thuần không chạy API. Chưa deploy lên website hiện tại trong tác vụ này.

Chưa có auth, durable rate limiting hoặc quota theo người dùng; nếu mở public cần cấu hình bảo vệ ở hosting/gateway. Việc triển khai các phần này không nằm trong module chấm một bài của tài liệu.

## Kiểm thử và benchmark

```sh
npm test
npm run build
npm run test:e2e
```

Unit tests kiểm tra làm tròn, category/thư, input và ảnh lỗi, evidence sai, thiếu tiêu chí, audit không được sửa điểm, chấm lại đúng tiêu chí/tối đa một lần, thiếu ảnh, JSON lỗi, quota và bảo vệ key. Playwright dùng mock API (không tốn lượt AI) cho trạng thái đầy đủ, một phần, lỗi, loading/cancel, upload, nháp, liên kết Nhật ký, phím tắt tiêu chí, export, light/dark, reflow và axe. Ảnh QA ở `.impeccable/review/scoring-*.png` dùng fixture điểm để kiểm tra giao diện, không phải bằng chứng độ chính xác chấm.

Đánh giá chất lượng bằng bài có reference thật từ giáo viên/giám khảo. Lưu JSON theo cấu trúc sau (`reference` phải đủ 4 tiêu chí đúng task, `runs` là một hoặc nhiều kết quả API nguyên bản):

```text
{
  "cases": [{
    "id": "unique-human-rated-essay-id",
    "task_type": "academic_task_2",
    "essay": "original text",
    "reference": { "task_response": <band>, "coherence_cohesion": <band>,
                   "lexical_resource": <band>, "grammatical_range_accuracy": <band> },
    "runs": [<saved ScoringResult>, <repeat ScoringResult>]
  }]
}
```

```sh
npm run benchmark:scoring -- path/to/dataset.json
```

Runner không gọi AI; tính MAE từng tiêu chí, tỷ lệ lệch ≤0.5, khoảng dao động qua các lần chấm, tỷ lệ các band giữ nguyên, tỷ lệ quote sai và coverage/scored vs rejected runs. Không coi kết quả chưa đầy đủ là band 0. Chưa có dữ liệu reference của giáo viên trong repo nên **chưa đo/calibrate độ chính xác band thực tế**. Không tự nhận kết quả chính thức hoặc chất lượng tương đương giám khảo.
