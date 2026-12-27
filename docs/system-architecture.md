# Cấu trúc backend

Mỗi tính năng là một thư mục `src/app/<tính_năng>/`. Trong thư mục chỉ có các file chính sau, thiếu file nào nghĩa là tính năng không cần file đó:

| File | Vai trò |
|---|---|
| `router.js` | Khai báo endpoint và middleware |
| `validator.js` | Schema Joi cho body, query, params |
| `controller.js` | Đọc request, gọi service, trả response; không query database |
| `service.js` | Nghiệp vụ chính |
| `model.js` | Schema Mongoose của tính năng |

Không đặt file hỗ trợ trong `src/app/<tính_năng>/`.

## Chỗ đặt các file khác

| Thư mục | Nội dung |
|---|---|
| `src/helpers/<tính_năng>/` | File hỗ trợ: mapper, quy tắc tính toán, tạo PDF, gọi API ngoài, các bước nhỏ của nghiệp vụ |
| `src/models/` | Model không thuộc riêng tính năng nào (`Customer`, `Role`, `PriceHistory`...); `index.js` đăng ký mọi model |
| `src/repositories/` | Query tách riêng khỏi service |
| `src/config`, `constants`, `middlewares`, `utils`, `jobs`, `realtime`, `seeders`, `migrations` | Phần dùng chung toàn hệ thống |

`src/app/router.js` gắn router của mọi tính năng dưới `/api/v1`.

## Tính năng dùng chung controller

Vài tính năng chỉ có router (và validator) riêng, còn controller lấy từ tính năng gốc:
`audit_logs` từ `activity_logs`, `public_leads` từ `leads`, `public_settings` từ `base_settings`, `public_wishlist` từ `wishlist`, `manage_chat` từ `live_chat`.

`customer_valuations` và `customer_purchases` dùng chung file hỗ trợ trong `src/helpers/customer_cpo/` và query trong `src/repositories/customer_cpo/`.

## Thêm tính năng mới

1. Tạo `src/app/<tính_năng>/` với các file chính cần dùng.
2. Gắn `router.js` vào `src/app/router.js`.
3. Nếu có model, export thêm trong `src/models/index.js`.

Các tài liệu `docs/KAN-*.md` viết trước lần sắp xếp này nên có thể ghi đường dẫn cũ.
