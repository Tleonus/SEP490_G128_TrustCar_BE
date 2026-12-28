# Nhật ký sửa tiếng Việt trên chứng nhận CPO

Ngày: 30/11/2026.

## Bối cảnh

Chứng nhận CPO trên web còn nhãn tiếng Anh; PDF dùng Helvetica/WinAnsi và chủ động bỏ dấu tiếng Việt. Các chuỗi tiếng Việt có sẵn cũng bị mất dấu khi xuất file.

## Thay đổi và quyết định

- Bổ sung chế độ Unicode tùy chọn cho trình tạo PDF, nhúng Noto Sans thường/đậm kèm giấy phép SIL Open Font License 1.1.
- Giữ dấu khi hiển thị, tìm kiếm và sao chép; dùng nhãn tiếng Việt và định dạng số Việt Nam trong chứng nhận.
- Dịch huy hiệu chứng nhận trên web, cửa sổ xem chứng nhận và tem in.
- Xuống dòng tên xe và chuỗi dài; chuyển nội dung dài sang trang tiếp theo để tránh chồng lên vùng mã QR.
- Giữ nguyên API, dữ liệu và quy trình nghiệp vụ. Trình xuất báo cáo lịch sử mặc định vẫn dùng nhánh cũ, không tự bật Unicode.

## Kiểm chứng

- Backend: 67 kiểm thử đạt trong 6 bộ kiểm thử.
- Frontend: 62 kiểm thử đạt trong 7 tệp; dựng bản phát hành, kiểm tra lint các tệp đã sửa và kiểm tra lỗi khoảng trắng trong diff đều đạt.
- PyMuPDF đọc và kết xuất độc lập các mẫu thường/tên xe dài/khuyết điểm dài: tiếng Việt có dấu, không có chữ vượt biên hoặc bị cắt.
- Chromium chạy thực tế ở kích thước máy tính và điện thoại với dữ liệu kiểm tra có kiểm soát: hiển thị và tải PDF đều đạt, không có lỗi thực thi.

## Triển khai và lưu ý

- Phải đóng gói các tệp phông `.ttf` và giấy phép trong `src/assets/fonts/` cùng backend.
- File PDF nguồn trong Downloads được giữ nguyên. Sau khi triển khai backend/frontend đã sửa, người dùng cần tạo hoặc tải lại chứng nhận để nhận bản có dấu.
- Không có kế hoạch đang mở cần đồng bộ; chưa tạo commit.
