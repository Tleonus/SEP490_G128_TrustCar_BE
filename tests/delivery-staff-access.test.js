/**
 * @file delivery-staff-access.test.js
 * @description DELIVERY_STAFF: a manager can create and assign it; it reaches its own profile and
 * password and nothing else. The names that no longer exist are refused by the user API.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-003
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-004
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-007
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-008
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-009
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-010
 */

import { setupAuthHarness } from './helpers/fakeAuthModels.js';
import { makeCaller, makeStaff } from './helpers/profileFixtures.js';

const h = await setupAuthHarness();
const call = makeCaller(h);
beforeEach(() => h.reset());

const ID = '507f1f77bcf86cd799439011';
const NEW_STAFF = { fullName: 'Giao Xe', email: 'giao@trustcar.vn', password: 'TrustCar2026' };

describe('what DELIVERY_STAFF may do', () => {
  test('reads and edits its own profile, and only name and phone', async () => {
    const { token } = await makeStaff(h, 'DELIVERY_STAFF');
    const profile = await call('get', '/api/v1/profile', token);
    expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({ role: 'DELIVERY_STAFF', editableFields: ['fullName', 'phone'] });
    expect((await call('patch', '/api/v1/profile', token).send({ fullName: 'Tên Mới' })).status).toBe(200);
  });

  test('changes its own password and signs in with the new one', async () => {
    const { token, email } = await makeStaff(h, 'DELIVERY_STAFF');
    const changed = await call('patch', '/api/v1/auth/change-password', token)
      .send({ currentPassword: 'TrustCar2026', newPassword: 'MatKhau2027', confirmPassword: 'MatKhau2027' });
    expect(changed.status).toBe(200);
    expect((await call('post', '/api/v1/auth/login').send({ email, password: 'MatKhau2027' })).status).toBe(200);
  });
});

describe('what DELIVERY_STAFF may not do → 403 and no change', () => {
  test.each([
    ['get', '/api/v1/users'], ['post', '/api/v1/users'], ['put', `/api/v1/users/${ID}/roles`],
    ['get', '/api/v1/manage/cars'], ['post', '/api/v1/manage/cars'],
    ['get', '/api/v1/leads'], ['get', '/api/v1/appointments'], ['get', '/api/v1/staff-attendance'],
    ['get', '/api/v1/deposits'], ['post', '/api/v1/deposits'], ['patch', `/api/v1/deposits/${ID}/refund`],
    ['get', `/api/v1/inspections/${ID}`], ['post', `/api/v1/inspections/cars/${ID}/draft`],
    ['put', `/api/v1/inspections/cars/${ID}/approve-sale`],
    ['get', '/api/v1/inventory/aging'], ['get', '/api/v1/manage/services'], ['get', '/api/v1/manage/blog'],
    ['get', '/api/v1/admin/activity-logs'], ['put', '/api/v1/settings/loan'], ['get', '/api/v1/profile/settings'],
  ])('%s %s', async (method, url) => {
    const { token } = await makeStaff(h, 'DELIVERY_STAFF');
    const before = JSON.stringify([...h.users.values()]);
    expect((await call(method, url, token).send(method === 'get' ? undefined : {})).status).toBe(403);
    expect(JSON.stringify([...h.users.values()])).toBe(before);
    expect(h.logs).toHaveLength(0);
  });
});

describe('managing staff', () => {
  let manager;
  beforeEach(async () => { manager = await makeStaff(h, 'MANAGER'); });

  test('the assignable roles are the four staff roles', async () => {
    const res = await call('get', '/api/v1/users/roles', manager.token);
    expect(res.status).toBe(200);
    expect(res.body.data.map((role) => role.name).sort()).toEqual(['DELIVERY_STAFF', 'INSPECTOR_STAFF', 'MANAGER', 'SALES_STAFF']);
  });

  test.each(['MANAGER', 'SALES_STAFF', 'INSPECTOR_STAFF', 'DELIVERY_STAFF'])('creates a %s account, audited', async (roleName) => {
    const res = await call('post', '/api/v1/users', manager.token).send({ ...NEW_STAFF, roleName });
    expect(res.status).toBe(201);
    const stored = [...h.users.values()].find((user) => user.email === NEW_STAFF.email);
    expect(stored).toMatchObject({ roleName, roleNames: [roleName] });
    expect(h.logs.at(-1)).toMatchObject({ eventType: 'USER_CREATED', metadata: { roleName } });
  });

  test('assigns DELIVERY_STAFF together with another role', async () => {
    const staff = await makeStaff(h, 'SALES_STAFF', { phone: '0911000222' });
    const res = await call('put', `/api/v1/users/${staff.id}/roles`, manager.token)
      .send({ roleIds: [String(h.roleIds.SALES_STAFF), String(h.roleIds.DELIVERY_STAFF)] });
    expect(res.status).toBe(200);
    expect(h.stored(staff.id).roleNames).toEqual(['SALES_STAFF', 'DELIVERY_STAFF']);
  });

  test.each(['ADMIN', 'INSPECTOR', 'GUEST'])('%s → 422 VALIDATION_ERROR when creating, editing or filtering', async (roleName) => {
    const staff = await makeStaff(h, 'SALES_STAFF', { phone: '0911000222' });
    const answers = [
      await call('post', '/api/v1/users', manager.token).send({ ...NEW_STAFF, roleName }),
      await call('put', `/api/v1/users/${staff.id}`, manager.token).send({ roleName }),
      await call('get', `/api/v1/users?roleName=${roleName}`, manager.token),
    ];
    answers.forEach((res) => {
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });
    expect(h.stored(staff.id).roleName).toBe('SALES_STAFF');
  });

  test.each(['SALES_STAFF', 'INSPECTOR_STAFF'])('%s cannot manage staff → 403', async (roleName) => {
    const { token } = await makeStaff(h, roleName, { phone: '0911000222' });
    expect((await call('get', '/api/v1/users/roles', token)).status).toBe(403);
    expect((await call('post', '/api/v1/users', token).send({ ...NEW_STAFF, roleName: 'MANAGER' })).status).toBe(403);
  });
});
