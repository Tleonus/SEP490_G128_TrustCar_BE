/**
 * @file legacy-role-permissions.test.js
 * @description A role name this version does not know grants nothing, even when a backend running
 * older code recreated its Role document, full of permissions, in the shared database.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-001
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-005
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-006
 */

import { setupAuthHarness } from './helpers/fakeAuthModels.js';
import { makeCaller, makeStaff } from './helpers/profileFixtures.js';
import { effectivePermissionsOf } from '../src/helpers/auth/effectivePermissions.js';
import { Permissions, ROLE_PERMISSIONS, Roles, StaffRoles } from '../src/constants/appConstants.js';

const h = await setupAuthHarness();
const call = makeCaller(h);
beforeEach(() => h.reset());

const ALL = Object.values(Permissions);
const roleDoc = (name, permissions = ALL) => ({ _id: `${name}-id`, name, permissions });

describe('role set', () => {
  test('exactly five roles can hold an account; GUEST is not one of them', () => {
    expect(Object.values(Roles).sort()).toEqual(['CUSTOMER', 'DELIVERY_STAFF', 'INSPECTOR_STAFF', 'MANAGER', 'SALES_STAFF']);
    expect([...StaffRoles].sort()).toEqual(['DELIVERY_STAFF', 'INSPECTOR_STAFF', 'MANAGER', 'SALES_STAFF']);
  });
});

describe('effectivePermissionsOf', () => {
  test.each(['ADMIN', 'INSPECTOR', 'GUEST', 'constructor'])('%s grants nothing, with or without its document', (name) => {
    expect(effectivePermissionsOf({ roleName: name, roleNames: [name], roles: [roleDoc(name)] })).toEqual([]);
    expect(effectivePermissionsOf({ roleName: name, roles: ['bare-id'] })).toEqual([]);
  });

  test('a half-migrated account (old name, renamed document) grants nothing', () => {
    expect(effectivePermissionsOf({ roleName: 'ADMIN', roleNames: ['ADMIN'], roles: [roleDoc('MANAGER')] })).toEqual([]);
  });

  test('an old role next to a known one adds nothing', () => {
    const user = { roleNames: ['SALES_STAFF', 'ADMIN'], roles: [roleDoc('SALES_STAFF', ['car:read']), roleDoc('ADMIN')] };
    expect(effectivePermissionsOf(user)).toEqual(['car:read']);
  });

  test('several known roles give the union, from documents or from the static matrix', () => {
    const roleNames = ['SALES_STAFF', 'INSPECTOR_STAFF'];
    const union = [...new Set(roleNames.flatMap((name) => ROLE_PERMISSIONS[name]))].sort();
    expect(effectivePermissionsOf({ roleNames, roles: roleNames.map((n) => roleDoc(n, ROLE_PERMISSIONS[n])) }).sort()).toEqual(union);
    expect(effectivePermissionsOf({ roleNames, roles: [] }).sort()).toEqual(union);
  });

  test('no account → no permission', () => expect(effectivePermissionsOf(null)).toEqual([]));
});

describe('over HTTP', () => {
  test('an ADMIN account left in the database is refused by role and by permission', async () => {
    const { id, token } = await makeStaff(h, 'MANAGER');
    Object.assign(h.stored(id), { roleName: 'ADMIN', roleNames: ['ADMIN'], roles: [roleDoc('ADMIN')] });

    expect((await call('get', '/api/v1/users', token)).status).toBe(403);
    expect((await call('get', '/api/v1/appointments', token)).status).toBe(403);
    expect((await call('get', '/api/v1/manage/services', token)).status).toBe(403);
  });
});
