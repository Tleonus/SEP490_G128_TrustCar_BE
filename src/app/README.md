# Backend TrustCar theo tính năng

Mỗi thư mục trong `src/app` chứa code của một tính năng. Để tìm nơi xử lý một API, tra tiền tố URL trong [router tổng](../routes/index.js), sau đó mở router của tính năng. Các trang chia sẻ HTML được gắn trực tiếp trong [app.js](../app.js).

## Ví dụ sửa bài viết

Hai API `/api/v1/public/blog` và `/api/v1/manage/blog` cùng dùng thư mục [blog](blog/).

| File | Khi nào cần sửa |
| --- | --- |
| [router.js](blog/router.js) | Đường dẫn, phương thức HTTP, phân quyền hoặc thứ tự middleware |
| [validator.js](blog/validator.js) | Quy tắc kiểm tra body, params và query |
| [controller.js](blog/controller.js) | Đọc request, gọi service và trả JSON |
| [service.js](blog/service.js) | Quy tắc nghiệp vụ và thao tác dữ liệu |
| [model.js](blog/model.js) | Schema Mongoose cho bài viết |
| [sync.service.js](blog/sync.service.js) | Đồng bộ bài viết từ nguồn bên ngoài |

FE đảm nhiệm phần hiển thị. API trả JSON qua các hàm trong [apiResponse.js](../utils/apiResponse.js).

## Tìm tính năng

| Nghiệp vụ | Thư mục |
| --- | --- |
| Đăng nhập, phân quyền, hồ sơ | [auth](auth/), [users](users/), [roles](roles/), [profile](profile/) |
| Quản lý xe, danh mục công khai, so sánh | [cars](cars/), [public_cars](public_cars/), [car_compare](car_compare/), [inventory](inventory/) |
| Lịch lái thử, lịch dịch vụ, điểm danh | [appointments](appointments/), [service_appointment](service_appointment/), [staff_attendance](staff_attendance/) |
| Liên hệ, tư vấn trực tiếp, chatbot | [leads](leads/), [live_chat](live_chat/), [chat](chat/) |
| Đặt cọc và thanh toán | [deposits](deposits/), [vnpay](vnpay/) |
| Kiểm định, báo cáo, định giá thu mua | [inspection](inspection/), [inspection_report](inspection_report/), [customer_cpo](customer_cpo/) |

## Thêm tính năng

1. Tạo thư mục theo tên nghiệp vụ dạng `snake_case`. Chỉ tạo các file cần dùng. Nếu có nhiều router hoặc model, đặt thêm tên mô tả như `public.router.js` và `message.model.js`.
2. Dùng import tương đối có đuôi `.js`. Giữ cấu hình và tiện ích dùng chung trong `src/config`, `src/constants`, `src/middlewares` và `src/utils`.
3. Đăng ký router trong [src/routes/index.js](../routes/index.js). Nếu thêm model vào danh sách đăng ký chung, cập nhật [src/models/index.js](../models/index.js).
4. Thêm test trong `tests/` và chạy `npm test` từ thư mục gốc BE.

Với nghiệp vụ lớn, có thể chia nhỏ service như [appointments/services](appointments/services/). Kiểm định và định giá CPO giữ các thư mục con `domain` cho quy tắc, `usecase` cho luồng xử lý, `infra` cho cơ sở dữ liệu và dịch vụ ngoài, `interface` cho giao tiếp HTTP.
