/**
 * @file role-data-guard.test.js
 * @description Startup on an empty, a not-yet-migrated and a migrated database.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-013
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-014
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-015
 */

import fs from 'node:fs';
import { jest } from '@jest/globals';
import Role from '../src/models/Role.js';
import User from '../src/app/users/model.js';
import { assertRoleDataReady, roleDataStateOf } from '../src/helpers/roles/roleDataGuard.js';
import { seedAdminAccount } from '../src/seeders/adminSeeder.js';
import { matches } from './helpers/fakeAppointmentQuery.js';

const hasAnyOf = (value, names) => [value].flat().some((name) => names.includes(name));
/** `$or` of `{ field: { $in } }`, where the field may be an array, as MongoDB does. */
const holdsAny = (user, filter) =>
  filter.$or.some((part) => Object.entries(part).every(([key, cond]) => hasAnyOf(user[key], cond.$in ?? [cond])));

let roles;
let users;
beforeEach(() => {
  roles = [];
  users = [];
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(User, 'countDocuments').mockImplementation(async (filter) => users.filter((u) => holdsAny(u, filter)).length);
  jest.spyOn(User, 'findOne').mockImplementation(async ({ isActive, ...filter }) =>
    users.find((u) => u.isActive === isActive && holdsAny(u, filter)) ?? null);
  jest.spyOn(User, 'create').mockImplementation(async (doc) => { users.push(doc); return doc; });
  jest.spyOn(Role, 'countDocuments').mockImplementation(async (filter) => roles.filter((r) => matches(r, filter)).length);
  jest.spyOn(Role, 'find').mockImplementation(() => ({ lean: async () => roles }));
  jest.spyOn(Role, 'findOne').mockImplementation(async (filter) => roles.find((r) => r.name === filter.name) ?? null);
  jest.spyOn(Role, 'insertMany').mockImplementation(async (docs) => {
    roles.push(...docs.map((d) => ({ _id: `${d.name}-id`, isActive: true, ...d })));
  });
  jest.spyOn(Role, 'updateOne').mockResolvedValue({ modifiedCount: 0 });
});
afterEach(() => jest.restoreAllMocks());

/** The same order as server.js. */
const start = async () => {
  await assertRoleDataReady();
  await Role.seedDefaultRoles();
  await seedAdminAccount();
};
const account = (...roleNames) => ({ roleName: roleNames[0], roleNames, isActive: true });

test('empty database → five roles and one MANAGER', async () => {
  await start();
  expect(roles.map((r) => r.name).sort()).toEqual(['CUSTOMER', 'DELIVERY_STAFF', 'INSPECTOR_STAFF', 'MANAGER', 'SALES_STAFF']);
  expect(users).toHaveLength(1);
  expect(users[0]).toMatchObject({ roleName: 'MANAGER', roleNames: ['MANAGER'], role: 'MANAGER-id' });
});

test.each([
  ['a single role', account('ADMIN')],
  ['a secondary role', account('SALES_STAFF', 'ADMIN')],
  ['the old single-role format', { roleName: 'ADMIN', isActive: true }],
])('ADMIN as %s and no MANAGER → stops, nothing written', async (_label, user) => {
  users.push(user);
  roles.push({ _id: 'a', name: 'ADMIN' });
  await expect(start()).rejects.toThrow(/npm run migrate:roles/);
  expect(Role.insertMany).not.toHaveBeenCalled();
  expect(Role.updateOne).not.toHaveBeenCalled();
  expect(User.create).not.toHaveBeenCalled();
});

test('migrated, but old code recreated ADMIN → warns with counts, continues, leaves it alone', async () => {
  users.push(account('MANAGER'), account('ADMIN'));
  roles.push({ _id: 'a', name: 'ADMIN' });
  await start();
  expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/1 account\(s\), 1 role\(s\)/));
  expect(users).toHaveLength(2);
  expect(roles.find((r) => r.name === 'ADMIN')).toEqual({ _id: 'a', name: 'ADMIN' });
});

test('migrated and clean → no warning; a MANAGER held as a secondary role is enough', async () => {
  users.push(account('SALES_STAFF', 'MANAGER'));
  await start();
  expect(console.warn).not.toHaveBeenCalled();
  expect(User.create).not.toHaveBeenCalled();
});

test('only INSPECTOR data left → a warning, not a stop', () => {
  expect(roleDataStateOf({ adminAccounts: 0, managerAccounts: 1, legacyAccounts: 2, legacyRoles: 1 })).toBe('legacy-leftovers');
});

test.each(['src/server.js', 'src/seeders/carSeeder.js'])('%s checks before it seeds', (file) => {
  const source = fs.readFileSync(file, 'utf8');
  const check = source.indexOf('await assertRoleDataReady()');
  expect(check).toBeGreaterThan(-1);
  expect(check).toBeLessThan(source.indexOf('await Role.seedDefaultRoles()'));
  expect(check).toBeLessThan(source.indexOf('await seedAdminAccount()'));
});
