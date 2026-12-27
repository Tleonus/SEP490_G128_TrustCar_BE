# API tự kiểm định và giá bán tham khảo cho khách

API này thay dữ liệu demo của trang `/ban-xe`. Mọi route dùng token khách hiện có và gắn hồ sơ với `req.user.customer`; client không được gửi `ownerId`.

Base path: `/api/v1/customer/vehicle-assessments`

## Luồng

1. `GET /templates/GASOLINE` hoặc `GET /templates/ELECTRIC` đọc revision KAN-52 và cấu hình showroom đã ghép đúng revision.
2. `POST /` tạo bản nháp; `PATCH /:id` chỉ cập nhật bản nháp của cùng chủ và revision. `GET /:id` chỉ đọc hồ sơ thuộc khách hiện tại.
3. `POST /:id/evidence` tải ảnh bằng multipart `fieldId` và `file`. Server kiểm chủ trước khi đọc nội dung upload, kiểm MIME/định dạng, giới hạn 5 MB và lưu Cloudinary ở chế độ `authenticated`. `GET /:id/evidence/:evidenceId` phát ảnh qua backend sau khi kiểm lại quyền.
4. `POST /:id/submit` chốt hồ sơ theo revision và trả kết quả kiểm định sơ bộ. Các tiêu chí cần xem xe trực tiếp tiếp tục chờ showroom.
5. `GET /:id/valuation-form` trả trường được phép, câu trả lời đã dùng lại và mục còn thiếu. `POST /:id/valuations` nhận `{ "attemptId": "…", "answers": {} }`; dùng lại cùng `attemptId` sẽ dùng snapshot đầu tiên.
6. Nếu kết quả là `ESTIMATED`, phản hồi có `label: "Giá bán tham khảo"`, `notice`, khoảng VND, phương pháp, loại nguồn và thời điểm. Khách vẫn liên hệ showroom để kiểm định trực tiếp và xác nhận giá thu mua.

Body tạo phiếu:

```json
{
  "templateKey": "GASOLINE",
  "revision": 4,
  "answers": {
    "make": "Hãng xe do khách khai báo",
    "year": 2021
  }
}
```

Đáp ứng thành công dùng envelope `{ "success": true, "message": "OK", "data": ... }`. Lỗi dùng `success`, `message` và `code` theo `sendError`. Hồ sơ và ảnh có `Cache-Control: private, no-store`.

## Cấu hình cần có trước khi bật

`TRUSTCAR_CPO_VALUATION_POLICY_JSON` là JSON của chính sách showroom theo revision. Nếu thiếu, sai JSON hoặc không khớp mẫu KAN-52 hiện hành, API trả `503 FEATURE_UNAVAILABLE` hoặc `409 ASSESSMENT_TEMPLATE_NOT_AVAILABLE`; hệ thống không tự tạo tiêu chí hay dùng giá mẫu.

```json
{
  "pricingVersion": "<ma-phien-ban-chinh-sach-gia>",
  "pricing": {
    "minimumSamples": 3,
    "minimumInternalSamples": 1,
    "listingMaxAgeDays": 90,
    "saleMaxAgeDays": 180,
    "yearRadius": 1,
    "mileageToleranceKm": 30000,
    "lowerPercentile": 0.25,
    "upperPercentile": 0.75,
    "queryLimit": 100,
    "maxTimeMs": 800
  },
  "market": {
    "enabled": false,
    "maxAgeDays": 90,
    "queryLimit": 10,
    "detailLimit": 3
  },
  "policies": [
    {
      "templateKey": "GASOLINE",
      "revision": 4,
      "version": "<ma-phien-ban-chinh-sach-showroom>",
      "minimumScore": 0.75,
      "minimumCompleteness": 1,
      "allowedAssessmentStatuses": ["PRELIMINARY_ELIGIBLE"],
      "fields": [
        { "id": "make", "label": "Hãng xe", "type": "TEXT", "required": true, "config": { "maxLength": 60 } },
        { "id": "model", "label": "Dòng xe", "type": "TEXT", "required": true, "config": { "maxLength": 100 } },
        { "id": "year", "label": "Năm sản xuất", "type": "NUMBER", "required": true, "config": { "min": 1900, "max": 2027, "integer": true } },
        { "id": "mileage", "label": "Số km đã đi", "type": "NUMBER", "required": true, "config": { "min": 0, "max": 2000000, "integer": true, "unit": "km" } },
        { "id": "documents_ok", "label": "Tình trạng giấy tờ", "type": "SINGLE_CHOICE", "required": true, "config": { "options": [
          { "id": "pass", "label": "Đầy đủ", "result": "PASS" },
          { "id": "fail", "label": "Chưa đầy đủ", "result": "FAIL" }
        ] } }
      ],
      "valuationFields": [
        { "id": "make", "label": "Hãng xe", "type": "TEXT", "required": true, "config": { "maxLength": 60 }, "reuseFrom": "make" },
        { "id": "model", "label": "Dòng xe", "type": "TEXT", "required": true, "config": { "maxLength": 100 }, "reuseFrom": "model" },
        { "id": "year", "label": "Năm sản xuất", "type": "NUMBER", "required": true, "config": { "min": 1900, "max": 2027, "integer": true }, "reuseFrom": "year" },
        { "id": "mileage", "label": "Số km đã đi", "type": "NUMBER", "required": true, "config": { "min": 0, "max": 2000000, "integer": true, "unit": "km" }, "reuseFrom": "mileage" }
      ],
      "criteria": {
        "<key-tieu-chi-KAN-52>": {
          "verification": "DECLARATION",
          "required": true,
          "excludesOnFail": false,
          "maxPoints": 1,
          "answerField": "documents_ok"
        }
      }
    }
  ]
}
```

Đây là **cấu trúc minh họa**, không phải bộ chính sách đã được cấu hình cho một showroom. Cần một entry cho đúng `templateKey` và `revision`; `criteria` phải khớp chính xác khóa tiêu chí của revision KAN-52. `fields` giữ câu hỏi và kết quả `PASS`/`FAIL` nội bộ; API chỉ công khai nhãn lựa chọn. Với `EVIDENCE`, đặt `evidenceField` là mã một mục trong danh mục ảnh chung, xem phần dưới. Với `IN_PERSON`, không dùng câu trả lời khách để chấm tiêu chí.

Để bật ReefAPI cho showroom, operator cần đặt `market.enabled: true`, `maxAgeDays`, `queryLimit` (1–50), `detailLimit` (1–5) và tùy chọn `regionId` từ danh sách khu vực Chợ Tốt. Đặt `pricing.minimumInternalSamples: 0` nếu showroom cho phép định giá dựa trên thị trường khi kho và lịch sử giao dịch thiếu xe tương đương. `minimumSamples` vẫn áp dụng cho tổng số mẫu đủ điều kiện. Cập nhật `pricingVersion` khi đổi chính sách. Lượt chưa có kết quả từ phiên bản cũ cần tạo lượt mới.

Đặt `TRUSTCAR_CPO_REEFAPI_API_KEY` trong kho cấu hình phía server. `TRUSTCAR_CPO_REEFAPI_TIMEOUT_MS` mặc định 5000 ms. Khi thị trường được bật và key có sẵn, mỗi lượt có một search và tối đa `detailLimit` lượt đọc chi tiết. [Tài liệu ReefAPI](https://reefapi.com/docs/chotot)

### Danh mục ảnh chung

10 mục ảnh bắt buộc và 8 mục tự chọn nằm trong `src/helpers/customer_cpo/domain/photoCatalog.js`, dùng chung cho xe xăng và xe điện. Câu hỏi kiểu `IMAGE` trong `fields` và `valuationFields` của cấu hình bị bỏ qua. Mã mục được lưu cùng ảnh của khách nên không đổi; tên và hướng dẫn thì đổi được.

- Tiêu chí `EVIDENCE` phải có `evidenceField` là một mã trong danh mục, ví dụ `photo_engine_bay`. Trỏ sai thì API phiếu trả `503 FEATURE_UNAVAILABLE` và log nêu tên tiêu chí.
- Trước khi chạy bản backend này trên một máy, chạy `npm run check:photo-config`. Lệnh chỉ đọc cấu hình, không kết nối database và không in giá trị cấu hình.
- Nộp phiếu hoặc gửi hồ sơ khi thiếu ảnh bắt buộc trả `422 ASSESSMENT_PHOTOS_REQUIRED`, `errors[].field` là mã mục còn thiếu.
- `DELETE /customer/vehicle-assessments/:id/evidence/:evidenceId` xóa một ảnh khi phiếu còn là bản nháp.

## Nguồn và cách tính hiện tại

- Chỉ đọc `cars` đang `AVAILABLE`, đang hoạt động và còn thời hạn niêm yết; cùng `sale_records` trạng thái `COMPLETED`. Không ghi vào hai nguồn này.
- Ngưỡng đối chiếu được ghim theo `pricingVersion` trong `pricing`: cùng hãng/dòng, đời lệch tối đa một năm, ODO lệch tối đa 30.000 km; niêm yết trong 90 ngày, giao dịch chốt trong 180 ngày; tối thiểu ba mẫu và khoảng thử nghiệm P25–P75. Showroom thay đổi ngưỡng phải phát hành `pricingVersion` mới.
- Tin Chợ Tốt được phân loại `MARKET_ASKING`. Adapter yêu cầu giá đầy đủ bằng VND, tin bán ô tô còn mới, hãng, dòng, năm và ODO phù hợp với chính sách đối chiếu. Khi khách khai phiên bản, tin phải khớp phiên bản. Nếu dữ liệu search đủ trường thì dùng ngay. Tin còn thiếu có thể được đọc chi tiết trong giới hạn `detailLimit`. Lỗi một chi tiết vẫn giữ các mẫu đã hợp lệ. Thuật toán trả `UNAVAILABLE` khi tổng nguồn hợp lệ dưới ngưỡng.
- Giá xe mới và quy tắc khấu hao lũy kế chưa được nối vì dữ liệu hiện có chỉ nêu tỷ lệ hằng năm, chưa có quy tắc chuyển đổi được duyệt. Thiếu mẫu hợp lệ thì API trả `UNAVAILABLE`; không tự đoán giá.
- Cổng AI nhận phương pháp, khoảng giá đã tính, số mẫu theo loại nguồn và tóm tắt tình trạng gồm mã tiêu chí, trạng thái, loại căn cứ và mức điều chỉnh. Backend chỉ chấp nhận nhóm giải thích có trong căn cứ đã gửi. Dữ liệu gửi model loại bỏ câu trả lời thô, ảnh, số điện thoại và định danh khách.
- Nếu thiếu cấu hình AI, API trả `VALUATION_ANALYSIS_UNAVAILABLE`. Khi AI đã cấu hình hết thời gian chờ hoặc không trả giải thích hợp lệ, khoảng giá đủ căn cứ vẫn có trạng thái `ESTIMATED`. Trường tùy chọn `analysisMode: "SOURCE_BASED"` cho biết phần giải thích lấy từ nguồn và tiêu chí tình trạng đã dùng. Trường này có trong kết quả POST và trong GET giá đã lưu, cả với giá bán và giá thu mua. FE hiển thị thông báo phần giải thích AI tạm thời chưa có. Lượt thiếu căn cứ hoặc không qua giới hạn thu mua giữ lý do không khả dụng tương ứng.

### Chọn Gemini API hoặc Ollama

- Với Gemini, đặt `TRUSTCAR_CPO_AI_PROVIDER=gemini` trong cấu hình backend. Có thể dùng `TRUSTCAR_CPO_GEMINI_API_KEY` và `TRUSTCAR_CPO_GEMINI_MODEL` riêng. Nếu để trống, backend dùng cấu hình `CHAT_LLM_API_KEY` và `CHAT_LLM_MODEL` khi `CHAT_LLM_BASE_URL` đúng endpoint Gemini tương thích OpenAI. Request chỉ đi tới máy chủ Gemini cố định. Timeout `TRUSTCAR_CPO_GEMINI_TIMEOUT_MS` mặc định 15000 ms.
- Với Ollama, để trống provider hoặc đặt `ollama`. Chọn model bằng `TRUSTCAR_CPO_OLLAMA_MODEL`. `TRUSTCAR_CPO_OLLAMA_TIMEOUT_MS` mặc định 8000 ms và `TRUSTCAR_CPO_OLLAMA_MAX_OUTPUT_TOKENS` mặc định 128.
- Key Gemini dùng cho AI giải thích giá. Để lấy giá Chợ Tốt, backend cần `TRUSTCAR_CPO_REEFAPI_API_KEY` và bật thị trường trong policy.

Trên Windows, launcher của repo chọn Gemini cho tiến trình backend và dùng key/model chat đã cấu hình. Kiểm tra cấu hình và trạng thái thiếu bằng `powershell -NoProfile -File scripts/start-cpo-gemini.ps1`. Có thể truyền `-ValuationPolicyPath <file JSON đã duyệt>` để nạp chính sách riêng cho tiến trình. Khi các cấu hình hợp lệ và môi trường đã sẵn sàng chạy thật, thêm `-Start` để chạy backend bằng `npm start`.
- Cần cấu hình Cloudinary hiện có để tải và đọc ảnh riêng tư. Ảnh chỉ được truy cập qua route xác thực.

Hai collection hồ sơ và lượt định giá là `customer_vehicle_assessments` và `customer_vehicle_valuation_attempts`. Adapter không tạo index hoặc chạy migration; `_id` mặc định MongoDB phân xử lượt trùng. Bật với khách thật vẫn cần cấu hình policy, KAN-52 revision, Ollama/Cloudinary và nghiệm thu quyền lưu ảnh theo quyết định tích hợp.

### Điều chỉnh khoảng giá theo tình trạng đã nộp

Mỗi entry trong `policies` cần có `conditionPricing` để định giá cho khách. Ví dụ minh họa với tiêu chí `ENGINE` đã có trong revision:

```json
{
  "conditionPricing": {
    "maxDiscountBps": 1000,
    "rules": {
      "ENGINE": { "failDiscountBps": 800 }
    }
  }
}
```

- `rules` dùng mã tiêu chí thực tế của revision. Showroom chọn mức giảm theo căn cứ của mình. `100` basis points bằng `1%`. Hệ thống cộng mức giảm cho mục đủ điều kiện và áp trần `maxDiscountBps` lên khoảng giá cơ sở.
- Mục `EVIDENCE` chỉ có thể giảm giá khi câu trả lời là `FAIL` và phiếu lúc nộp có ảnh thuộc hồ sơ, tải cho đúng mục đó. Kiểm tra này xác nhận tham chiếu ảnh. Showroom vẫn cần xem ảnh hoặc xe để xác nhận tình trạng. Mục `DECLARATION` chỉ giảm nếu showroom bật `allowDeclared: true`. Mục `IN_PERSON` chờ kiểm tra trực tiếp. FE lấy lời giải thích từ `data.explanation` như trước.
- Khi đổi quy tắc giá, phát hành `pricingVersion` mới và cập nhật `valuationPolicyVersion` của policy thu mua nội bộ cho khớp. Nếu đổi mapping tiêu chí hoặc scoring, phát hành đúng revision và phiên bản policy. Phiếu phải khớp chính sách chấm tại thời điểm nộp.
- Thiếu quy tắc cho revision trả `VALUATION_POLICY_UNAVAILABLE`. Lượt mới lấy và lưu snapshot tình trạng. Lượt đã có kết quả tiếp tục trả kết quả đã lưu. Với lượt cũ chưa có kết quả và thiếu snapshot tình trạng, `VALUATION_CONDITION_RESTART_REQUIRED` yêu cầu tạo `attemptId` mới.
- FE hiện tạo mã lượt mới khi khách chỉnh thông tin định giá. Nếu gặp `VALUATION_CONDITION_RESTART_REQUIRED` trên lượt cũ, chỉnh lại thông tin định giá rồi bấm tính lại.

## Giá thu mua tham khảo cho khách

Chế độ này dùng policy riêng bên trong `TRUSTCAR_CPO_VALUATION_POLICY_JSON`. Ví dụ cấu hình sau đang tắt. Điền số liệu showroom đã duyệt trước khi đặt `enabled: true`.

```json
{
  "purchaseQuote": {
    "enabled": false,
    "version": "purchase-quote-pilot-v1",
    "outsideCostsVnd": null,
    "riskReserveVnd": null,
    "targetProfitVnd": 20000000,
    "negotiationReserveVnd": null,
    "rangeWidthVnd": null
  }
}
```

- Tất cả khoản tiền dùng VND nguyên. Lợi nhuận phải dương, các khoản còn lại cần số nguyên không âm. Chỉ đặt 0 khi showroom đã xác nhận khoản đó bằng 0. Phát hành `purchaseQuote.version` mới khi đổi các khoản, giữ version chấm phiếu đã nộp.
- GET valuation form trả `priceType: "PURCHASE_REFERENCE"` khi showroom bật chế độ. FE gửi trường này cùng `attemptId` và `answers` ở POST valuations. Client cũ có thể bỏ qua trường mới để tiếp tục dùng giá bán tham khảo.
- Backend lấy cận dưới của khoảng giá bán lại sau điều chỉnh tình trạng. Nó trừ chi phí, dự phòng và lợi nhuận để xác định trần nội bộ. Cận trên hiển thị tiếp tục trừ mức chừa thương lượng. Cận dưới hiển thị bằng cận trên trừ độ rộng khoảng. Nếu không có khoảng dương hợp lệ hoặc policy thiếu, `data.status: "UNAVAILABLE"` với `data.reason: "PURCHASE_QUOTE_UNAVAILABLE"`; FE giữ lựa chọn liên hệ.
- Kết quả thành công có `priceType: "PURCHASE_REFERENCE"` và nhãn **Giá thu mua tham khảo từ TrustCar**. `range` chỉ chứa khoảng hiển thị cho khách. API và Gemini không nhận breakdown tài chính nội bộ. Trạng thái thu mua không khả dụng không trả kèm giá bán thay thế.
- Giá đã lưu giữ đúng loại và nội dung. Khi gửi lại cùng `attemptId` với loại giá khác, hoặc policy thu mua của lượt dang dở đã đổi, API trả `VALUATION_ATTEMPT_RESTART_REQUIRED`. FE tạo mã lượt mới từ thông tin đang có.

## Mở lại hồ sơ đã thẩm định

Hai route dùng JWT của khách và lấy chủ hồ sơ từ phiên đăng nhập. Các đường dẫn dưới đây tính từ `/api/v1/customer/vehicle-assessments`.

- `GET /?limit=12&cursor=…` trả `data: { "items": [], "nextCursor": null }` khi chưa có hồ sơ đã nộp. `limit` mặc định 12, từ 1 đến 30. Bỏ `cursor` khi đọc trang đầu. Dùng nguyên `nextCursor` cho trang kế tiếp. Cursor không hợp lệ trả `422 VALIDATION_ERROR`.
- Mỗi mục có `id`, `templateKey`, `submittedAt`, `assessmentStatus` và `vehicle`. `vehicle` có thể gồm `make`, `model`, `variant`, `year` và `mileage`. Danh sách xếp giảm dần theo ngày nộp, sau đó theo ID. Danh sách chỉ có phiếu đã nộp.
- `GET /:id` đọc hồ sơ gốc. `GET /:id/valuations/latest` đọc kết quả định giá thành công gần nhất theo thời điểm định giá rồi ID lượt. Cùng dạng dữ liệu công khai `ESTIMATED` với POST định giá, giữ loại giá và thời điểm cũ. Phiếu thuộc khách chưa có kết quả trả `data: { "status": "NOT_ESTIMATED" }`. Hồ sơ không tìm thấy hoặc khác chủ trả `404 ASSESSMENT_NOT_FOUND`.
- Hai route đọc không tạo lượt, không gọi AI hoặc nguồn giá. Trên FE, **Liên hệ showroom** mở các kênh sẵn có trong hồ sơ đang xem. **Thẩm định xe khác** trở lại biểu mẫu trống và dùng POST tạo mã hồ sơ mới khi khách lưu.

## API đề xuất trần thu mua cho nhân viên

`POST /api/v1/staff/customer-cpo/purchase-proposals` yêu cầu JWT của nhân viên và quyền `customer-cpo:purchase-proposal`. Quyền mặc định thuộc ADMIN. Các khoản nội bộ dùng đơn vị VND nguyên.

```json
{
  "requestId": "purchase-20261130-001",
  "vehicle": { "make": "Toyota", "model": "Camry", "variant": "2.5Q", "year": 2022, "mileage": 30000 },
  "outsideCosts": [
    { "code": "REPAIR", "amountVnd": 10000000, "evidenceRef": "inspection-123" }
  ],
  "customerDesiredPriceVnd": 380000000
}
```

- `variant` và `customerDesiredPriceVnd` có thể bỏ qua. Nhân viên khai từng khoản chi phí kèm mã tham chiếu căn cứ. Có thể khai khoản 0 VND khi đã kiểm tra và có căn cứ. Danh sách thiếu hoặc rỗng trả `PURCHASE_COSTS_UNAVAILABLE`.
- Dùng lại cùng `requestId` khi gửi lại cùng dữ liệu đã chuẩn hóa. Khi đổi dữ liệu để tính lại, tạo `requestId` mới. Mã được xét riêng theo tài khoản nhân viên.
- Giá bán lại, dự phòng và lợi nhuận mục tiêu được tính hoặc nạp trên server. Payload chứa các trường này bị từ chối.

| HTTP | Cách đọc kết quả |
| --- | --- |
| 200 `data.status = AVAILABLE` | Hiển thị `proposal.ceilingVnd`, `recommendedPurchaseVnd`, `expectedProfitVnd`, `customerPriceStatus` và `breakdown`. `resaleEstimate` chứa khoảng giá, phương pháp, căn cứ từng nguồn và phiên bản pricing. `purchasePolicy` chứa phiên bản và cách chọn giá bán lại. |
| 200 `data.status = UNAVAILABLE` | Hiển thị lý do trong `data.reason`. Các trường hợp thường gặp gồm thiếu chi phí, thiếu policy, thiếu mẫu hoặc trần không dương. |
| 401 / 403 | Yêu cầu đăng nhập hoặc báo thiếu quyền. |
| 409 | `PURCHASE_PROPOSAL_REFERENCE_CONFLICT`: mã đã được dùng với dữ liệu khác. |
| 422 | `VALIDATION_ERROR`: dữ liệu sai kiểu, giá trị ngoài phạm vi hoặc có trường không hợp lệ. |
| 503 | `PURCHASE_PROPOSAL_UNAVAILABLE`: backend tạm thời chưa xử lý được. |

Showroom cấu hình `TRUSTCAR_CPO_PURCHASE_POLICY_JSON` phía server với `version`, `valuationPolicyVersion` khớp `pricingVersion` trong `TRUSTCAR_CPO_VALUATION_POLICY_JSON`, `targetProfitVnd` dương, `riskReserveVnd` không âm và `resalePriceStrategy` là `LOWER_BOUND`, `MIDPOINT` hoặc `UPPER_BOUND`. Khi toàn bộ mẫu hợp lệ là giá rao, trần thu mua dùng cận dưới làm giá bán lại dự kiến, sau đó trừ chi phí ngoài giá mua, dự phòng và lợi nhuận mục tiêu. Backend lưu đề xuất có trần dương trong `customer_cpo_purchase_proposals`. Mã yêu cầu đã lưu trả lại cùng snapshot ngay cả khi nguồn giá tạm gián đoạn.
