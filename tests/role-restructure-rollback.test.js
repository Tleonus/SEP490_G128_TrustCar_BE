/**
 * @file role-restructure-rollback.test.js
 * @description Undoing the role migration from its backup file.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-024
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-025
 */

import mongoose from 'mongoose';
import { runMigration } from '../scripts/migrate-role-restructure.js';
import { fakeCollection, legacyData } from './helpers/fakeRoleCollections.js';

const DB = 'trustcar_test';
const ROLLBACK = ['--rollback', `--confirm-db=${DB}`, '--backup-file=b.json'];

/** Collections already migrated, plus the backup exactly as it is read back from disk. */
const migrated = async () => {
  const data = legacyData();
  const original = data.users.map(({ email, roleName, roleNames }) => ({ email, roleName, roleNames }));
  const state = { writes: 0, failAfter: null };
  const collections = { roles: fakeCollection(data.roles, state), users: fakeCollection(data.users, state) };
  let backup;
  const run = async (argv, overrides = {}) => {
    const lines = [];
    const exitCode = await runMigration({
      argv, collections, dbName: DB, log: (line) => lines.push(line),
      saveBackup: async (content) => { backup = JSON.parse(JSON.stringify(content)); return 'b.json'; },
      loadBackup: async () => backup,
      toId: (id) => new mongoose.Types.ObjectId(id),
      ...overrides,
    });
    return { exitCode, text: lines.join('\n') };
  };
  await run(['--apply', `--confirm-db=${DB}`]);
  state.writes = 0;
  return {
    ...data, original, state, run,
    names: () => data.users.slice(0, original.length).map(({ email, roleName, roleNames }) => ({ email, roleName, roleNames })),
    byEmail: (email) => data.users.find((user) => user.email === email),
  };
};

test('puts back every role name and signs the accounts out again', async () => {
  const t = await migrated();
  expect((await t.run(ROLLBACK)).exitCode).toBe(0);
  expect(t.roles.map((role) => role.name)).toEqual(['ADMIN', 'SALES_STAFF', 'INSPECTOR', 'CUSTOMER']);
  expect(t.names()).toEqual(t.original);
  expect(t.byEmail('admin@trustcar.vn').tokenVersion).toBe(5);
  expect(t.byEmail('sales@trustcar.vn').tokenVersion).toBe(3);
});

test('skips an account whose roles changed since, and names it', async () => {
  const t = await migrated();
  const edited = t.byEmail('inspector@trustcar.vn');
  edited.roleNames = ['SALES_STAFF'];
  edited.roleName = 'SALES_STAFF';
  const { exitCode, text } = await t.run(ROLLBACK);
  expect(exitCode).toBe(0);
  expect(text).toContain(`changed since the migration): ${edited._id}`);
  expect(edited).toMatchObject({ roleNames: ['SALES_STAFF'], tokenVersion: 4 });
  expect(t.byEmail('admin@trustcar.vn').roleName).toBe('ADMIN');
});

test('lists accounts the old code cannot use, such as a new DELIVERY_STAFF', async () => {
  const t = await migrated();
  const _id = new mongoose.Types.ObjectId();
  t.users.push({ _id, email: 'giao@trustcar.vn', roleName: 'DELIVERY_STAFF', roleNames: ['DELIVERY_STAFF'] });
  const { text } = await t.run(ROLLBACK);
  expect(text).toContain(`old code cannot use: ${_id}`);
  expect(t.users.at(-1).roleName).toBe('DELIVERY_STAFF');
});

test('interrupted rollback can be run again; a further run changes nothing', async () => {
  const t = await migrated();
  t.state.failAfter = 3;
  await expect(t.run(ROLLBACK)).rejects.toThrow('connection lost');
  t.state.failAfter = null;
  expect((await t.run(ROLLBACK)).exitCode).toBe(0);
  expect(t.names()).toEqual(t.original);
  const { writes } = t.state;
  expect((await t.run(ROLLBACK)).exitCode).toBe(0);
  expect(t.state.writes).toBe(writes);
});

describe('refused, nothing written', () => {
  test.each([
    ['no --confirm-db', ['--rollback', '--backup-file=b.json'], {}, 2],
    ['another file', ROLLBACK, { loadBackup: async () => ({ feature: 'other' }) }, 2],
    ['a backup of another database', ROLLBACK, { loadBackup: async () => ({ feature: 'role-restructure', database: 'prod', roles: [], users: [] }) }, 2],
    ['an unreadable file', ROLLBACK, { loadBackup: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }, 2],
  ])('%s', async (_label, argv, overrides, expected) => {
    const t = await migrated();
    expect((await t.run(argv, overrides)).exitCode).toBe(expected);
    expect(t.state.writes).toBe(0);
  });

  test('old code already recreated the ADMIN role', async () => {
    const t = await migrated();
    t.roles.push({ _id: new mongoose.Types.ObjectId(), name: 'ADMIN' });
    const { exitCode, text } = await t.run(ROLLBACK);
    expect(exitCode).toBe(1);
    expect(text).toContain('Another ADMIN role already exists.');
    expect(t.state.writes).toBe(0);
  });
});
