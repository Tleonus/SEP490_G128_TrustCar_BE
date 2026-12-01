# Tách bạch vai trò: INSPECTOR · SALES_STAFF · ADMIN

Tài liệu chốt lại ranh giới nghiệp vụ giữa ba vai trò nội bộ của TrustCar, các bất biến
bảo vệ tài khoản quản trị, và danh sách thay đổi trong mã nguồn.

Trước đây repo đi qua hai hướng ngược nhau: KAN-54 gộp `INSPECTOR` vào `SALES_STAFF`,
rồi KAN-94 tách `INSPECTOR` ra nhưng chỉ thêm permission mà không bỏ quyền tương ứng
của `SALES_STAFF`. Kết quả: hai vai trò chồng nhau và có một số quyền "chết" (có
permission nhưng route chặn bằng role).

---

## 1. Ranh giới nghiệp vụ

| Nghiệp vụ | ADMIN | SALES_STAFF | INSPECTOR |
|---|---|---|---|
| Tạo/sửa xe, ảnh xe, đổi trạng thái xe | ✅ | ✅ | ❌ |
| Inventory aging + chạy markdown giảm giá | ✅ | ✅ | ❌ |
| Khách hàng, lead, lịch hẹn, đặt cọc | ✅ | ✅ | ❌ |
| Dịch vụ showroom (đọc / ghi) | ✅ / ✅ | ✅ / ❌ | ❌ |
| Marketing caption | ✅ | ✅ | ❌ |
| Xem chứng nhận CPO của xe | ✅ | ✅ (chỉ đọc) | ✅ |
| Lập draft, điền checklist, upload ảnh kiểm định | ✅ | ❌ | ✅ |
| Nộp biên bản (submit) | ✅ | ❌ | ✅ |
| Duyệt / từ chối CPO | ✅ | ❌ | ❌ |
| **Đưa xe APPROVED_CPO lên sàn bán** | ✅ | ✅ | ❌ |
| Quản lý người dùng, cấu hình, nhật ký | ✅ | ❌ | ❌ |

Quy tắc một dòng: **người kiểm định ký biên bản, người bán hàng bán xe, quản trị viên
duyệt chứng nhận và quản trị hệ thống.** Ai kiêm nhiệm cả hai thì được gán cả hai role
(`SALES_STAFF` + `INSPECTOR`) — quyền hiệu lực là hợp của hai role (KAN-93).

### Vòng đời xe và người chịu trách nhiệm

```
INCOMING ──(sales: tạo xe / status change)──▶ UNDER_INSPECTION
UNDER_INSPECTION ──(inspector: draft → checklist → submit)──▶ PENDING_APPROVAL
PENDING_APPROVAL ──(admin: approve)──▶ APPROVED_CPO   |  ──(admin: reject)──▶ REJECTED → UNDER_INSPECTION
APPROVED_CPO ──(sales: approve-sale)──▶ AVAILABLE
AVAILABLE ──(customer đặt cọc)──▶ RESERVED ──(sales: confirm/complete)──▶ SOLD
```

Trách nhiệm của kiểm định viên **kết thúc ở bước submit**; bước đưa xe lên sàn là quyết
định thương mại của bộ phận bán hàng.

---

## 2. Ma trận permission (nguồn chân lý: `src/constants/appConstants.js`)

```
ADMIN        = toàn bộ Permissions (gồm inspection:admin)
SALES_STAFF  = car:* + customer:* + lead:* + appointment:* + report:view
               + inspection:read (chỉ đọc) + service:read
INSPECTOR    = car:read + inspection:read + inspection:write + inspection:submit
CUSTOMER     = []
```

Những điểm đã sửa so với trước:

- `SALES_STAFF` **bỏ** `inspection:submit`. Quyền này trước đây là quyền chết: route
  submit chặn bằng `requireRole(INSPECTOR)` nên không bao giờ dùng được, nhưng nó làm
  ma trận quyền mâu thuẫn với hành vi thật.
- `SALES_STAFF` **giữ** `inspection:read` có chủ đích: nhân viên bán hàng cần biết xe đã
  đạt CPO hay chưa trước khi tư vấn/bán.
- Route `PUT /inspections/cars/:id/approve-sale` chuyển từ `INSPECTOR + inspection:submit`
  sang `SALES_STAFF/ADMIN + car:status_change`.
- Route đọc chi tiết biên bản (`GET /inspections/:id`) giới hạn ở `INSPECTOR`/`ADMIN`;
  `SALES_STAFF` chỉ đọc được mức chứng nhận (`/certificates`, `/cars/:id/current-certificate`).
- `GET/POST /inventory/aging*` trước đây chỉ có `verifyToken` — **bất kỳ tài khoản đăng
  nhập nào, kể cả CUSTOMER, đều gọi được markdown giảm giá hàng loạt**. Nay yêu cầu
  `ADMIN/SALES_STAFF + car:update`.

---

## 3. Bất biến cho tài khoản quản trị

Ba quy tắc, áp dụng cho mọi đường thao tác (role, khoá, vô hiệu hoá):

1. **Luôn còn ít nhất một ADMIN sử dụng được.** "Sử dụng được" = `isActive: true` và
   không bị khoá. Kiểm tra theo `roleNames` (đa role), không chỉ `roleName`.
2. **Thu hồi ADMIN phải có lý do.** Lý do vào `ActivityLog` (event `USER_ROLE_CHANGED`,
   `metadata.reason`) để tra cứu sau.
3. **Thu hồi có hiệu lực ngay.** `tokenVersion` tăng → mọi JWT cũ của tài khoản đó mất
   hiệu lực; người bị thu hồi phải đăng nhập lại.

Được phép: admin A thu hồi ADMIN của admin B (còn admin khác); admin tự bỏ quyền mình
nếu còn admin khác. Bị chặn: gỡ ADMIN của admin cuối; deactivate hoặc khoá admin cuối.

Đường cũ `PUT /api/v1/users/:id` (đổi role bằng một giá trị `roleName`) bị siết lại:
từ chối tài khoản đa role (`409 MULTI_ROLE_USE_ROLES_ENDPOINT`) thay vì âm thầm ghi đè
cả tập role — trước đây một `ADMIN + INSPECTOR` có thể bị thu về đúng một role mà người
gọi không hay.

---

## 4. Thay đổi trong mã nguồn

Backend:

| File | Thay đổi |
|---|---|
| `src/constants/appConstants.js` | Bỏ `inspection:submit` khỏi `SALES_STAFF`; bổ sung khối tài liệu phân vai trên `ROLE_PERMISSIONS` |
| `src/interface/inspection/inspectionRouter.js` | `approve-sale` → `SALES_STAFF/ADMIN + car:status_change`; ghi chú ranh giới đọc biên bản |
| `src/routes/inventoryRoutes.js` | Thêm `requireRole(ADMIN, SALES_STAFF)` + `car:update` |
| `src/services/userService.js` | `countOtherActiveAdmins`, `assertAnotherAdminRemains`, `requireAdminRevocationReason`; áp cho `updateUserRoles`, `updateUser`, `deactivateUser`, `lockUser` |
| `src/routes/userRoutes.js`, `src/controllers/userController.js` | Nhận `reason` khi đổi role |
| `src/constants/systemMessages.js` | `LAST_ADMIN` phủ cả trường hợp gỡ role |

Frontend:

| File | Thay đổi |
|---|---|
| `src/layouts/AdminLayout.jsx` | Mỗi mục menu khai báo `roles`; menu lọc theo vai trò (kiểm định viên không thấy CRM/cọc/cấu hình); nhãn vai trò hiển thị đủ với tài khoản kiêm nhiệm |
| `src/router/AdminLanding.jsx` | `/admin` vào đúng trang theo vai trò: kiểm định viên → hàng chờ kiểm định |
| `src/features/user-management/components/RoleAssignModal.jsx` | Bỏ tick ADMIN → hiện ô lý do bắt buộc; chặn submit khi thiếu |
| `src/features/user-management/utils/roleSelection.js` | `requiresAdminRemovalReason`, `validateAdminRemoval` (hàm thuần, có test) |
| `src/features/user-management/{api,hooks}` | Truyền `reason` xuống `PUT /users/:id/roles` |

---

## 5. Test

| File | Nội dung |
|---|---|
| `tests/role-separation.test.js` (10 TC) | Sales không lập/nộp biên bản nhưng đọc được chứng nhận; inspector không vào kho xe/lead; approve-sale thuộc về sales; inventory aging chặn inspector và customer |
| `tests/admin-role-revocation.test.js` (16 TC) | Thu hồi ADMIN có lý do + audit + mất phiên; thiếu lý do → `REASON_REQUIRED`; admin cuối → `LAST_ADMIN`; admin đa role được đếm; admin đang khoá không tính; endpoint legacy chặn tài khoản đa role |
| `tests/rbac-multi-role.test.js` | Cập nhật kỳ vọng: `SALES_STAFF` chỉ còn `inspection:read` |
| `src/features/user-management/utils/roleSelection.test.js` | Thêm ca cho lý do thu hồi ADMIN |

Chạy:

```bash
cd TrustCar-BackEnd
NODE_OPTIONS=--experimental-vm-modules npx jest \
  tests/role-separation.test.js tests/admin-role-revocation.test.js \
  tests/rbac-multi-role.test.js tests/inspector-role-routes.test.js \
  tests/user-role-assignment.test.js --runInBand
```

Harness đã bổ sung `User.countDocuments` và `Role.find` (kèm `$or`/`$and`/`$in` và
semantics "array chứa giá trị") để test được các truy vấn đếm admin.

---

## 6. Kiểm chứng nhanh bằng tay

```bash
# 1) Sales không được mở draft kiểm định
curl -X POST http://localhost:3000/api/v1/inspections/cars/<carId>/draft \
  -H "Authorization: Bearer <SALES_TOKEN>"        # 403

# 2) Sales đưa xe đã đạt CPO lên sàn
curl -X PUT http://localhost:3000/api/v1/inspections/cars/<carId>/approve-sale \
  -H "Authorization: Bearer <SALES_TOKEN>"        # 200, xe → AVAILABLE

# 3) Thu hồi ADMIN của tài khoản khác (còn admin khác)
curl -X PUT http://localhost:3000/api/v1/users/<userId>/roles \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"roleIds":["<SALES_ROLE_ID>"],"reason":"Chuyển sang phụ trách kinh doanh"}'

# 4) Gỡ ADMIN của admin cuối
#    → 400 { "code": "LAST_ADMIN" }
# 5) Gỡ ADMIN mà không nhập lý do
#    → 400 { "code": "REASON_REQUIRED" }
```
