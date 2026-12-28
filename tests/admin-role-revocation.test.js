/**
 * @file admin-role-revocation.test.js
 * @description Cấp/thu hồi role MANAGER phải luôn có đường lùi (SEP490-G128).
 *
 * Quy tắc nghiệp vụ:
 *  1. MANAGER của một tài khoản khác luôn thu hồi được, miễn hệ thống còn ít nhất
 *     một MANAGER đang hoạt động và không bị khoá.
 *  2. Thu hồi MANAGER bắt buộc nhập lý do; lý do vào ActivityLog.
 *  3. Việc thu hồi áp dụng ngay: tokenVersion tăng → phiên cũ mất hiệu lực.
 *  4. Không thao tác nào được để hệ thống mất MANAGER cuối (gỡ role, deactivate, lock).
 *  5. Endpoint cũ PUT /users/:id không được làm rơi role của tài khoản đa role.
 */

import request from 'supertest';
import { setupAuthHarness } from './helpers/fakeAuthModels.js';

const h = await setupAuthHarness();
const api = () => request(h.app);

const { updateUserRoles, updateUser, deactivateUser, lockUser } = await import('../src/app/users/service.js');
const { login } = await import('../src/app/auth/service.js');
const { verifyTokenOfType, isTokenCurrent } = await import('../src/utils/authTokens.js');
const { default: User } = await import('../src/app/users/model.js');

const PASSWORD = 'TrustCar2026';

beforeEach(() => h.reset());

const makeAdmin = (email) => h.createUser({ roleName: 'MANAGER', email });

/** Phiên còn hiệu lực sau khi đổi role hay không (tokenVersion). */
const sessionAlive = async (accessToken, userId) => {
  const decoded = verifyTokenOfType(accessToken, 'access');
  const stored = await User.findById(userId).select('+tokenVersion');
  return isTokenCurrent(decoded, stored);
};

const rolesOf = (id) => h.stored(id).roleNames;

// ═══════════════════════════════════════════════════════════════════════════
// Thu hồi MANAGER của người khác
// ═══════════════════════════════════════════════════════════════════════════

describe('thu hồi role MANAGER của tài khoản khác', () => {
  test('thành công khi còn admin khác, có lý do, và mất quyền ngay lập tức', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');
    const { accessToken } = await login({ email: 'admin2@trustcar.vn', password: PASSWORD, ipAddress: '127.0.0.1' });

    const updated = await updateUserRoles({
      userId: target.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: acting.id,
      reason: 'Chuyển sang phụ trách kinh doanh',
      ipAddress: '127.0.0.1',
    });

    expect(updated.roleNames).toEqual(['SALES_STAFF']);
    expect(rolesOf(target.id)).toEqual(['SALES_STAFF']);
    expect(await sessionAlive(accessToken, target.id)).toBe(false);

    const audit = h.logs.find((entry) => entry.eventType === 'USER_ROLE_CHANGED');
    expect(audit.changes.before.roleNames).toEqual(['MANAGER']);
    expect(audit.changes.after.roleNames).toEqual(['SALES_STAFF']);
    expect(audit.metadata.reason).toBe('Chuyển sang phụ trách kinh doanh');
  });

  test('bắt buộc nhập lý do — thiếu lý do thì không đổi role', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');

    await expect(updateUserRoles({
      userId: target.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: acting.id,
      ipAddress: '127.0.0.1',
    })).rejects.toMatchObject({ code: 'REASON_REQUIRED', statusCode: 400 });

    expect(rolesOf(target.id)).toEqual(['MANAGER']);
  });

  test('lý do toàn khoảng trắng cũng bị từ chối', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');

    await expect(updateUserRoles({
      userId: target.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: acting.id,
      reason: '   ',
    })).rejects.toMatchObject({ code: 'REASON_REQUIRED' });

    expect(rolesOf(target.id)).toEqual(['MANAGER']);
  });

  test('tự bỏ quyền MANAGER được khi còn admin khác', async () => {
    const self = await makeAdmin('admin1@trustcar.vn');
    await makeAdmin('admin2@trustcar.vn');

    const updated = await updateUserRoles({
      userId: self.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: self.id,
      reason: 'Bàn giao quản trị',
    });

    expect(updated.roleNames).toEqual(['SALES_STAFF']);
  });

  test('thêm MANAGER thì không cần lý do', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const staff = await h.createUser({ roleName: 'SALES_STAFF', email: 'staff@trustcar.vn' });

    const updated = await updateUserRoles({
      userId: staff.id,
      roleIds: [h.roleIds.SALES_STAFF, h.roleIds.MANAGER],
      updatedByUserId: acting.id,
    });

    expect(updated.roleNames).toEqual(['SALES_STAFF', 'MANAGER']);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Bất biến: luôn còn một MANAGER sử dụng được
// ═══════════════════════════════════════════════════════════════════════════

describe('không bao giờ để mất MANAGER cuối cùng', () => {
  test('không gỡ được MANAGER của admin duy nhất', async () => {
    const only = await makeAdmin('only@trustcar.vn');

    await expect(updateUserRoles({
      userId: only.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: only.id,
      reason: 'Muốn nghỉ việc',
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });

    expect(rolesOf(only.id)).toEqual(['MANAGER']);
  });

  test('không deactivate được admin duy nhất', async () => {
    const only = await makeAdmin('only@trustcar.vn');

    await expect(deactivateUser({
      targetUserId: only.id,
      requestingUserId: '000000000000000000000001',
      ipAddress: '127.0.0.1',
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });

    expect(h.stored(only.id).isActive).toBe(true);
  });

  test('deactivate admin khác được khi còn admin thứ hai', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');

    await deactivateUser({
      targetUserId: target.id,
      requestingUserId: acting.id,
      ipAddress: '127.0.0.1',
    });

    expect(h.stored(target.id).isActive).toBe(false);
  });

  test('không khoá được admin duy nhất', async () => {
    const only = await makeAdmin('only@trustcar.vn');

    await expect(lockUser({
      targetUserId: only.id,
      requestingUserId: '000000000000000000000001',
      reason: 'Tạm khoá',
      ipAddress: '127.0.0.1',
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });

  test('admin đa role (SALES_STAFF + MANAGER) cũng được đếm', async () => {
    // Nếu chỉ đếm roleName thì tài khoản này bị coi là "không phải admin"
    // và có thể bị khoá, làm hệ thống mất admin cuối.
    const only = await h.createUser({
      roleName: 'SALES_STAFF',
      roleNames: ['SALES_STAFF', 'MANAGER'],
      email: 'multi@trustcar.vn',
    });

    await expect(lockUser({
      targetUserId: only.id,
      requestingUserId: '000000000000000000000001',
      reason: 'Tạm khoá',
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });

  test('admin đang bị khoá không được tính là admin sử dụng được', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');

    // Khoá admin2 (hợp lệ vì còn admin1), rồi thử gỡ MANAGER của admin1.
    await lockUser({ targetUserId: target.id, requestingUserId: acting.id, reason: 'Nghỉ phép' });
    await expect(updateUserRoles({
      userId: acting.id,
      roleIds: [h.roleIds.SALES_STAFF],
      updatedByUserId: target.id,
      reason: 'Chuyển bộ phận',
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Endpoint cũ PUT /users/:id không được làm rơi role
// ═══════════════════════════════════════════════════════════════════════════

describe('PUT /users/:id (legacy) an toàn với tài khoản đa role', () => {
  test('từ chối đổi role của tài khoản giữ nhiều role', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const multi = await h.createUser({
      roleName: 'SALES_STAFF',
      roleNames: ['SALES_STAFF', 'INSPECTOR_STAFF'],
      email: 'multi@trustcar.vn',
    });

    await expect(updateUser({
      userId: multi.id,
      updates: {},
      newRoleName: 'INSPECTOR_STAFF',
      updatedByUserId: acting.id,
    })).rejects.toMatchObject({ code: 'MULTI_ROLE_USE_ROLES_ENDPOINT', statusCode: 409 });

    expect(rolesOf(multi.id)).toEqual(['SALES_STAFF', 'INSPECTOR_STAFF']);
  });

  test('không hạ cấp được admin duy nhất qua endpoint cũ', async () => {
    const only = await makeAdmin('only@trustcar.vn');

    await expect(updateUser({
      userId: only.id,
      updates: {},
      newRoleName: 'SALES_STAFF',
      reason: 'Đổi vai trò',
      updatedByUserId: only.id,
    })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Hợp đồng HTTP
// ═══════════════════════════════════════════════════════════════════════════

describe('PUT /api/v1/users/:id/roles', () => {
  const tokenOf = async (email) => (await login({ email, password: PASSWORD, ipAddress: '127.0.0.1' })).accessToken;

  test('thu hồi MANAGER kèm lý do trả 200', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');
    const token = await tokenOf(acting.email);

    const res = await api()
      .put(`/api/v1/users/${target.id}/roles`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ roleIds: [String(h.roleIds.SALES_STAFF)], reason: 'Chuyển sang kinh doanh' });

    expect(res.status).toBe(200);
    expect(res.body.data.roleNames).toEqual(['SALES_STAFF']);
  });

  test('thiếu lý do trả 400 REASON_REQUIRED', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const target = await makeAdmin('admin2@trustcar.vn');
    const token = await tokenOf(acting.email);

    const res = await api()
      .put(`/api/v1/users/${target.id}/roles`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ roleIds: [String(h.roleIds.SALES_STAFF)] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REASON_REQUIRED');
  });

  test('gỡ admin cuối trả 400 LAST_ADMIN', async () => {
    const acting = await makeAdmin('admin1@trustcar.vn');
    const token = await tokenOf(acting.email);

    const res = await api()
      .put(`/api/v1/users/${acting.id}/roles`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ roleIds: [String(h.roleIds.SALES_STAFF)], reason: 'Tự hạ quyền' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('LAST_ADMIN');
  });
});
