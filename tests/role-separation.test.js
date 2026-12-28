/**
 * @file role-separation.test.js
 * @description Tách bạch quyền giữa ba vai trò nội bộ (SEP490-G128).
 *
 * Ma trận mong muốn:
 *  - INSPECTOR_STAFF   : lập & nộp biên bản CPO (inspection:write/submit), chỉ đọc xe.
 *  - SALES_STAFF : kinh doanh (xe, khách, lead, lịch hẹn, cọc) + đọc chứng nhận CPO;
 *                  KHÔNG được lập/nộp biên bản; được đưa xe APPROVED_CPO lên sàn.
 *  - MANAGER       : toàn quyền, gồm duyệt/từ chối CPO và quản trị người dùng.
 *
 * Phần quản lý người dùng & thu hồi MANAGER nằm ở admin-role-revocation.test.js.
 */

import request from 'supertest';
import { Permissions } from '../src/constants/appConstants.js';
import { setupInspectionHarness } from './helpers/fakeInspectionModels.js';

const h = await setupInspectionHarness();
const api = () => request(h.app);
const as = (actor) => ({ Authorization: actor.auth });
const BASE = '/api/v1/inspections';

beforeEach(() => h.reset());

const openDraft = (carId, actor) => api().post(`${BASE}/cars/${carId}/draft`).set(as(actor));
const approveSale = (carId, actor) => api().put(`${BASE}/cars/${carId}/approve-sale`).set(as(actor));

// ═══════════════════════════════════════════════════════════════════════════
// SALES_STAFF — kinh doanh, chỉ đọc phần kiểm định
// ═══════════════════════════════════════════════════════════════════════════

describe('SALES_STAFF chỉ đọc, không được lập biên bản kiểm định', () => {
  test('không mở được draft, không chạy checklist, không vào hàng chờ kiểm định', async () => {
    const sales = await h.loginAs('SALES_STAFF');
    const carId = h.createCar();

    await openDraft(carId, sales).expect(403);
    await api().post(`${BASE}/cars/${carId}/inspect`).set(as(sales)).send({}).expect(403);
    await api().get(`${BASE}/queue`).set(as(sales)).expect(403);
  });

  test('đọc được chứng nhận CPO của xe nhưng không mở được biên bản gốc', async () => {
    const inspector = await h.loginAs('INSPECTOR_STAFF');
    const sales = await h.loginAs('SALES_STAFF');
    const carId = h.createCar({ status: 'UNDER_INSPECTION' });

    const { body } = await openDraft(carId, inspector).expect(201);
    const inspectionId = body.data._id;

    // Chứng nhận / trạng thái CPO: mọi nhân sự đều xem được (cần biết xe đã đạt CPO chưa).
    const certificate = await api().get(`${BASE}/cars/${carId}/current-certificate`).set(as(sales));
    expect(certificate.status).not.toBe(403);

    // Biên bản gốc (toàn bộ câu trả lời checklist): chỉ INSPECTOR_STAFF/MANAGER.
    await api().get(`${BASE}/${inspectionId}`).set(as(sales)).expect(403);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// INSPECTOR_STAFF — chỉ kiểm định, không kinh doanh
// ═══════════════════════════════════════════════════════════════════════════

describe('INSPECTOR_STAFF không có quyền kinh doanh', () => {
  test('không vào được quản lý kho xe', async () => {
    const inspector = await h.loginAs('INSPECTOR_STAFF');
    await api().get('/api/v1/manage/cars').set(as(inspector)).expect(403);
  });

  test('không đọc được lead / CRM', async () => {
    const inspector = await h.loginAs('INSPECTOR_STAFF');
    await api().get('/api/v1/leads').set(as(inspector)).expect(403);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// APPROVED_CPO → AVAILABLE: việc của người bán, không phải người kiểm
// ═══════════════════════════════════════════════════════════════════════════

describe('Đưa xe đạt CPO lên sàn bán (APPROVED_CPO → AVAILABLE)', () => {
  test('SALES_STAFF chuyển được trạng thái xe', async () => {
    const sales = await h.loginAs('SALES_STAFF');
    const carId = h.createCar({ status: 'APPROVED_CPO' });

    const res = await approveSale(carId, sales).expect(200);
    expect(res.body.data.status).toBe('AVAILABLE');
    expect(h.car(carId).status).toBe('AVAILABLE');
  });

  test('MANAGER cũng chuyển được', async () => {
    const admin = await h.loginAs('MANAGER');
    const carId = h.createCar({ status: 'APPROVED_CPO' });
    await approveSale(carId, admin).expect(200);
    expect(h.car(carId).status).toBe('AVAILABLE');
  });

  test('INSPECTOR_STAFF bị chặn — trách nhiệm kết thúc ở bước submit', async () => {
    const inspector = await h.loginAs('INSPECTOR_STAFF');
    const carId = h.createCar({ status: 'APPROVED_CPO' });

    await approveSale(carId, inspector).expect(403);
    expect(h.car(carId).status).toBe('APPROVED_CPO');
  });

  test('SALES_STAFF vẫn phải có quyền car:status_change', async () => {
    const sales = await h.loginAs('SALES_STAFF');
    const carId = h.createCar({ status: 'APPROVED_CPO' });

    // Chỉ còn quyền đọc kiểm định: sai quyền cho bước thương mại.
    h.setPopulatedRoles(sales.id, { SALES_STAFF: [Permissions.INSPECTION_READ] });
    await approveSale(carId, sales).expect(403);
    expect(h.car(carId).status).toBe('APPROVED_CPO');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Các endpoint định giá / kho hàng không mở cho người ngoài bộ phận bán hàng
// ═══════════════════════════════════════════════════════════════════════════

describe('Inventory aging & markdown chỉ dành cho MANAGER/SALES_STAFF', () => {
  test.each(['INSPECTOR_STAFF', 'CUSTOMER'])('%s nhận 403', async (role) => {
    const actor = await h.loginAs(role);

    await api().get('/api/v1/inventory/aging').set(as(actor)).expect(403);
    await api()
      .post('/api/v1/inventory/aging/execute-markdown')
      .set(as(actor))
      .send({ carIds: [] })
      .expect(403);
  });
});
