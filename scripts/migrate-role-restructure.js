/**
 * @file migrate-role-restructure.js
 * @description One-off migration of the stored role names: ADMIN → MANAGER, INSPECTOR → INSPECTOR_STAFF.
 *
 * Usage (npm run migrate:roles -- <flags>):
 *   (no flags) | --dry-run                                   read-only report; WRITES NOTHING (the default)
 *   --apply    --confirm-db=<name>                           write a backup file, then rename
 *   --rollback --confirm-db=<name> --backup-file=<path>      put the old names back from that file
 *
 * Safety rules:
 *   - the target is MONGODB_URI; the connection string is never printed;
 *   - `--apply` / `--rollback` refuse to run unless `--confirm-db` equals the connected database;
 *   - it stops, writing nothing, when old and new names both exist, when no usable MANAGER would
 *     remain, or when the backup file cannot be written;
 *   - role documents keep their _id, so account references stay valid; nothing is deleted;
 *   - every write is filtered by _id AND the value read before, so an interrupted run can simply be
 *     started again, and a second run changes nothing;
 *   - changed accounts are signed out (tokenVersion + 1);
 *   - STOP every backend running the old code first: on start it would recreate the old roles;
 *   - take a database BACKUP first (mongodump / Atlas snapshot). The file here only undoes role names.
 *
 * Exit codes: 0 done / report printed, 1 blocked or incomplete, 2 wrong usage (nothing was written).
 *
 * Ref: .sdd/features/role-restructure/SPEC.md (REQ-016…025)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import {
  FEATURE, backupErrors, buildBackup, formatPlan, formatRollback, planRoleMigration, planRollback,
} from '../src/migrations/roleRestructure.js';

const MODES = ['--dry-run', '--apply', '--rollback'];
const BATCH_SIZE = 200;
const BACKUP_DIR = 'logs'; // git-ignored
const USER_FIELDS = { _id: 1, roleName: 1, roleNames: 1, isActive: 1, lockedUntil: 1 };

/** @returns {{ mode: string, confirmDb: string|null, backupFile: string|null, errors: string[] }} */
export const parseArgs = (argv) => {
  const errors = [];
  const flags = [];
  const values = { '--confirm-db': null, '--backup-file': null };
  argv.forEach((arg) => {
    const [name, ...rest] = arg.split('=');
    if (MODES.includes(arg)) flags.push(arg);
    else if (Object.hasOwn(values, name) && arg.includes('=')) values[name] = rest.join('=') || null;
    else errors.push(`Unknown argument: ${arg}`);
  });
  if (new Set(flags).size > 1) errors.push('Choose only one of --dry-run, --apply or --rollback.');
  const mode = (flags[0] ?? '--dry-run').slice(2);
  if (mode === 'rollback' && !values['--backup-file']) errors.push('--rollback needs --backup-file=<path>.');
  return { mode, confirmDb: values['--confirm-db'], backupFile: values['--backup-file'], errors };
};

const readData = async ({ roles, users }) => ({
  roles: await roles.find({}, { projection: { _id: 1, name: 1 } }).toArray(),
  users: await users.find({}, { projection: USER_FIELDS }).toArray(),
});

/** Matches the document only while its role fields are still exactly `fields`. */
const unchanged = (fields) => ({
  roleName: fields.roleName === undefined ? { $exists: false } : fields.roleName,
  roleNames: fields.roleNames === undefined ? { $exists: false } : { $eq: fields.roleNames },
});

const writeNames = async ({ roles, users }, roleChanges, userChanges, log) => {
  let rolesChanged = 0;
  for (const { _id, from, to } of roleChanges) {
    // eslint-disable-next-line no-await-in-loop
    const result = await roles.updateOne({ _id, name: from }, { $set: { name: to } });
    rolesChanged += result.modifiedCount ?? 0;
  }
  let usersChanged = 0;
  for (let start = 0; start < userChanges.length; start += BATCH_SIZE) {
    const operations = userChanges.slice(start, start + BATCH_SIZE).map(({ _id, before, after }) => ({
      updateOne: { filter: { _id, ...unchanged(before) }, update: { $set: after, $inc: { tokenVersion: 1 } } },
    }));
    // eslint-disable-next-line no-await-in-loop
    const result = await users.bulkWrite(operations, { ordered: false });
    usersChanged += result.modifiedCount ?? 0;
  }
  log(`Roles changed: ${rolesChanged} of ${roleChanges.length}`);
  log(`Accounts changed: ${usersChanged} of ${userChanges.length}`);
  return rolesChanged === roleChanges.length && usersChanged === userChanges.length;
};

/**
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-017
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-019
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-023
 */
const migrate = async ({ mode, collections, dbName, saveBackup, log }) => {
  const plan = planRoleMigration(await readData(collections));
  formatPlan(plan).forEach((line) => log(line));

  if (mode === 'dry-run') {
    log('Dry run only: nothing was written.');
    return 0;
  }
  if (plan.blockers.length > 0) {
    log('Stopped: nothing was written.');
    return 1;
  }
  if (!plan.hasChanges) {
    log('0 changes: the data already uses the new names. Nothing was written.');
    return 0;
  }

  let file;
  try {
    file = await saveBackup(buildBackup({ plan, dbName }));
  } catch (error) {
    log(`Stopped: the backup file could not be written (${error.code ?? error.message}). The database was not changed.`);
    return 1;
  }
  log(`Backup file: ${file}`);

  await writeNames(collections, plan.roleUpdates, plan.userUpdates, log);
  const check = planRoleMigration(await readData(collections));
  if (check.hasChanges || check.totals.managersAfter !== plan.totals.managersAfter) {
    log('Incomplete: data changed while the script ran. Keep the backup file and run --apply again.');
    return 1;
  }
  log('Done. Start the new backend now; changed accounts must sign in again.');
  return 0;
};

/**
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-024
 * @ears .sdd/features/role-restructure/SPEC.md#REQ-025
 */
const rollback = async ({ backupFile, collections, dbName, loadBackup, toId, log }) => {
  let backup;
  try {
    backup = await loadBackup(backupFile);
  } catch (error) {
    log(`ERROR The backup file could not be read (${error.code ?? error.name}). Nothing was written.`);
    return 2;
  }
  const errors = backupErrors(backup, dbName);
  if (errors.length > 0) {
    errors.forEach((line) => log(`ERROR ${line} Nothing was written.`));
    return 2;
  }

  const plan = planRollback({ backup, ...(await readData(collections)) });
  formatRollback(plan).forEach((line) => log(line));
  if (plan.blockers.length > 0) {
    log('Stopped: nothing was written.');
    return 1;
  }
  const complete = await writeNames(
    collections,
    plan.roleUpdates.map(({ _id, from, to }) => ({ _id: toId(_id), from: to, to: from })),
    plan.userUpdates.map(({ _id, before, after }) => ({ _id: toId(_id), before: after, after: before })),
    log,
  );
  log(complete ? 'Rollback done.' : 'Incomplete: data changed while the script ran. Run --rollback again.');
  return complete ? 0 : 1;
};

/**
 * Runs the migration. Nothing here connects or touches the disk: the caller passes both in.
 *
 * @param {object} p
 * @param {string[]} p.argv
 * @param {{ roles: object, users: object }} p.collections  MongoDB collections.
 * @param {string} p.dbName  Database those collections belong to.
 * @param {(backup: object) => Promise<string>} p.saveBackup  Returns the path written.
 * @param {(path: string) => Promise<object>} p.loadBackup
 * @param {(id: string) => unknown} p.toId  Turns an id from the file back into a database id.
 * @param {(line: string) => void} [p.log]
 * @returns {Promise<0|1|2>} Exit code.
 */
export const runMigration = async ({ argv, log = console.log, ...context }) => {
  const { mode, confirmDb, backupFile, errors } = parseArgs(argv);
  if (errors.length > 0) {
    errors.forEach((line) => log(`ERROR ${line}`));
    return 2;
  }
  log(`Target database: ${context.dbName}`);
  log(`Mode: ${mode.toUpperCase()}`);
  if (mode !== 'dry-run' && confirmDb !== context.dbName) {
    log(`ERROR --${mode} needs --confirm-db=${context.dbName} (the database you are connected to). Nothing was written.`);
    return 2;
  }
  return mode === 'rollback'
    ? rollback({ ...context, backupFile, log })
    : migrate({ ...context, mode, log });
};

const saveBackup = async (backup) => {
  const file = path.resolve(BACKUP_DIR, `${FEATURE}-${backup.createdAt.replace(/[:.]/g, '-')}.json`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(backup, null, 2), { flag: 'wx' }); // never overwrite an earlier backup
  return file;
};

const main = async () => {
  const argv = process.argv.slice(2);
  if (parseArgs(argv).errors.length > 0) {
    process.exitCode = await runMigration({ argv });
    return;
  }
  await import('dotenv/config'); // only when run as a script, so importing this file (tests) never reads .env
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not defined. Check your .env file.');
    process.exitCode = 2;
    return;
  }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
  try {
    const { db, name } = mongoose.connection;
    process.exitCode = await runMigration({
      argv,
      collections: { roles: db.collection('roles'), users: db.collection('users') },
      dbName: name,
      saveBackup,
      loadBackup: async (file) => JSON.parse(await fs.readFile(file, 'utf8')),
      toId: (id) => new mongoose.Types.ObjectId(id),
    });
  } finally {
    await mongoose.disconnect();
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('Role migration failed:', error.message);
    process.exit(1);
  });
}
