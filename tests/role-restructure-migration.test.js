/**
 * @file role-restructure-migration.test.js
 * @description The role migration against fake collections: it writes nothing unless told to, keeps
 * ids, order and credentials, stops on doubtful data, and can be interrupted and run again.
 *
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-016
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-017
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-018
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-019
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-020
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-021
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-022
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-023
 */

import { parseArgs, runMigration } from '../scripts/migrate-role-restructure.js';
import { fakeCollection, legacyData } from './helpers/fakeRoleCollections.js';

const DB = 'trustcar_test';
const APPLY = ['--apply', `--confirm-db=${DB}`];

const setup = (data = legacyData()) => {
  const state = { writes: 0, failAfter: null };
  const backups = [];
  const collections = { roles: fakeCollection(data.roles, state), users: fakeCollection(data.users, state) };
  const run = async (argv, overrides = {}) => {
    const lines = [];
    const exitCode = await runMigration({
      argv, collections, dbName: DB, log: (line) => lines.push(line),
      saveBackup: async (backup) => { backups.push({ backup, writesBefore: state.writes }); return 'logs/backup.json'; },
      ...overrides,
    });
    return { exitCode, text: lines.join('\n') };
  };
  return { ...data, state, backups, run, byEmail: (email) => data.users.find((user) => user.email === email) };
};
const snapshot = ({ roles, users }) => JSON.stringify({ roles, users });

describe('parseArgs', () => {
  test('defaults to a dry run', () => {
    expect(parseArgs([])).toEqual({ mode: 'dry-run', confirmDb: null, backupFile: null, errors: [] });
  });
  test.each([
    [['--aply'], /Unknown argument/], [['--confirm-db'], /Unknown argument/],
    [['--apply', '--rollback', '--backup-file=x'], /only one/], [['--dry-run', '--apply'], /only one/],
    [['--rollback'], /needs --backup-file/],
  ])('%j is refused', (argv, message) => expect(parseArgs(argv).errors.join()).toMatch(message));
});

describe('writes nothing', () => {
  test.each([[[]], [['--dry-run']]])('%j reports counts only', async (argv) => {
    const t = setup();
    const before = snapshot(t);
    const { exitCode, text } = await t.run(argv);
    expect(exitCode).toBe(0);
    expect(text).toContain('Roles to rename: 2 of 4');
    expect(text).toContain('Accounts to update: 5 of 7');
    expect(text).toContain('ADMIN → MANAGER: 4 account(s)');
    expect(text).toContain('INSPECTOR → INSPECTOR_STAFF: 2 account(s)');
    expect(text).toContain('Usable administrators: 3 now, 3 MANAGER after');
    expect(snapshot(t)).toBe(before);
    expect(t.backups).toHaveLength(0);
  });

  test.each([[['--apply']], [['--apply', '--confirm-db=other']]])('%j without the right database name → exit 2', async (argv) => {
    const t = setup();
    expect((await t.run(argv)).exitCode).toBe(2);
    expect(t.state.writes).toBe(0);
  });

  test('the backup file cannot be written → exit 1', async () => {
    const t = setup();
    const { exitCode, text } = await t.run(APPLY, { saveBackup: async () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); } });
    expect(exitCode).toBe(1);
    expect(text).toMatch(/EACCES.*database was not changed/);
    expect(t.state.writes).toBe(0);
  });

  test('ADMIN and MANAGER both exist → exit 1 with the accounts on each side', async () => {
    const data = legacyData();
    data.roles.push({ _id: 'new', name: 'MANAGER' });
    data.users.at(-2).roleName = 'MANAGER';
    data.users.at(-2).roleNames = ['MANAGER'];
    const t = setup(data);
    const { exitCode, text } = await t.run(APPLY);
    expect(exitCode).toBe(1);
    expect(text).toContain('BLOCKING ADMIN (4 account(s)) and MANAGER (1 account(s)) both exist.');
    expect(t.state.writes).toBe(0);
    expect(t.backups).toHaveLength(0);
  });

  test('no usable MANAGER would remain → exit 1', async () => {
    const data = legacyData();
    data.users = data.users.filter((user) => ['locked@trustcar.vn', 'inspector@trustcar.vn'].includes(user.email));
    const t = setup(data);
    const { exitCode, text } = await t.run(APPLY);
    expect(exitCode).toBe(1);
    expect(text).toContain('No usable MANAGER would remain');
    expect(t.state.writes).toBe(0);
  });
});

describe('--apply', () => {
  test('renames roles and accounts; ids, order and credentials stay', async () => {
    const t = setup();
    const before = structuredClone(t.users.map(({ email, password, isActive, lockedUntil }) => ({ email, password, isActive, lockedUntil })));
    const ids = t.roles.map((role) => String(role._id));
    const refs = t.users.map((user) => [String(user.role), (user.roles ?? []).map(String)]);

    expect((await t.run(APPLY)).exitCode).toBe(0);

    expect(t.roles.map((role) => role.name)).toEqual(['MANAGER', 'SALES_STAFF', 'INSPECTOR_STAFF', 'CUSTOMER']);
    expect(t.roles.map((role) => String(role._id))).toEqual(ids);
    expect(t.users.map((user) => [String(user.role), (user.roles ?? []).map(String)])).toEqual(refs);
    expect(t.byEmail('multi@trustcar.vn')).toMatchObject({
      roleName: 'SALES_STAFF', roleNames: ['SALES_STAFF', 'INSPECTOR_STAFF', 'MANAGER'],
    });
    expect(t.byEmail('old@trustcar.vn').roleName).toBe('MANAGER');
    expect(t.byEmail('old@trustcar.vn')).not.toHaveProperty('roleNames');
    expect(t.users.map(({ email, password, isActive, lockedUntil }) => ({ email, password, isActive, lockedUntil }))).toEqual(before);
  });

  test('signs out the changed accounts only', async () => {
    const t = setup();
    await t.run(APPLY);
    expect(t.byEmail('admin@trustcar.vn').tokenVersion).toBe(4);
    expect(t.byEmail('old@trustcar.vn').tokenVersion).toBe(1);
    expect(t.byEmail('sales@trustcar.vn').tokenVersion).toBe(3);
    expect(t.byEmail('khach@trustcar.vn').tokenVersion).toBe(3);
  });

  test('saves the backup before the first write; backup and log hold no personal data', async () => {
    const t = setup();
    const { text } = await t.run(APPLY);
    expect(t.backups).toHaveLength(1);
    expect(t.backups[0].writesBefore).toBe(0);
    const { backup } = t.backups[0];
    expect(backup).toMatchObject({ feature: 'role-restructure', database: DB });
    expect(backup.roles).toHaveLength(2);
    expect(backup.users).toHaveLength(5);
    expect(JSON.stringify(backup) + text).not.toMatch(/@|hash-|090|mongodb|tokenVersion/);
  });

  test('a second run reports 0 changes and writes nothing', async () => {
    const t = setup();
    await t.run(APPLY);
    const before = snapshot(t);
    const { exitCode, text } = await t.run(APPLY);
    expect(exitCode).toBe(0);
    expect(text).toContain('0 changes');
    expect(snapshot(t)).toBe(before);
    expect(t.backups).toHaveLength(1);
  });

  test.each([1, 2, 4])('interrupted after %i write(s): running again finishes, each account signed out once', async (failAfter) => {
    const t = setup();
    t.state.failAfter = failAfter;
    await expect(t.run(APPLY)).rejects.toThrow('connection lost');
    t.state.failAfter = null;
    expect((await t.run(APPLY)).exitCode).toBe(0);
    expect(t.users.some((user) => [user.roleName, ...(user.roleNames ?? [])].some((name) => ['ADMIN', 'INSPECTOR'].includes(name)))).toBe(false);
    expect(t.byEmail('admin@trustcar.vn').tokenVersion).toBe(4);
    expect(t.byEmail('inspector@trustcar.vn').tokenVersion).toBe(4);
  });

  test('an account edited while the script runs is not overwritten → exit 1, run again', async () => {
    const t = setup();
    const { exitCode, text } = await t.run(APPLY, {
      saveBackup: async () => { t.byEmail('admin@trustcar.vn').roleNames = ['ADMIN', 'SALES_STAFF']; return 'f'; },
    });
    expect(exitCode).toBe(1);
    expect(text).toContain('Incomplete');
    expect((await t.run(APPLY)).exitCode).toBe(0);
    expect(t.byEmail('admin@trustcar.vn').roleNames).toEqual(['MANAGER', 'SALES_STAFF']);
  });
});
