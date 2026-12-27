/**
 * @file setup-sell-requests.js
 * @description Creates the `customer_sell_requests` collection and its indexes.
 *
 * Usage (npm run setup:sell-requests -- <flags>):
 *   (no flags) | --dry-run            read-only report; WRITES NOTHING (the default)
 *   --apply    --confirm-db=<name>    create what is missing
 *
 * Safety rules:
 *   - the target is MONGODB_URI; the connection string is never printed;
 *   - `--apply` refuses to run unless `--confirm-db` equals the database actually connected;
 *   - only this one collection is touched; no document is read, changed or deleted, and an index
 *     is never dropped. Running it twice changes nothing;
 *   - an index that has the right name but another definition stops the script for a human.
 *
 * Exit codes: 0 done / report printed, 1 blocked or failed, 2 wrong usage (nothing was written).
 *
 * Ref: .sdd/features/used-car-consignment/SPEC.md (REQ-001, REQ-004)
 */

import mongoose from 'mongoose';
import { pathToFileURL } from 'url';
import { missingIndexes, SELL_REQUEST_COLLECTION } from '../src/migrations/sellRequestIndexes.js';

export function parseArgs(argv) {
  const errors = [];
  let confirmDb = null;
  const flags = new Set();
  for (const arg of argv) {
    if (arg.startsWith('--confirm-db=')) confirmDb = arg.slice('--confirm-db='.length) || null;
    else if (arg === '--apply' || arg === '--dry-run') flags.add(arg);
    else errors.push(`Unknown argument: ${arg}`);
  }
  if (flags.size > 1) errors.push('Choose one of --apply or --dry-run, not both.');
  return { apply: flags.has('--apply'), confirmDb, errors };
}

const describeIndex = ({ options }) => `${options.name}${options.unique ? ' (unique)' : ''}`;

/**
 * Nothing here connects: the caller passes the database.
 * @param {{ argv: string[], db: object, log?: (line: string) => void }} input
 * @returns {Promise<{ exitCode: 0|1|2 }>}
 */
export async function runSetup({ argv, db, log = console.log }) {
  const { apply, confirmDb, errors } = parseArgs(argv);
  if (errors.length > 0) {
    errors.forEach(line => log(`ERROR ${line}`));
    return { exitCode: 2 };
  }
  log(`Target database: ${db.databaseName}`);
  log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);
  if (apply && confirmDb !== db.databaseName) {
    log(`ERROR --apply needs --confirm-db=${db.databaseName} (the database you are connected to). Nothing was written.`);
    return { exitCode: 2 };
  }

  const exists = (await db.listCollections({ name: SELL_REQUEST_COLLECTION }, { nameOnly: true }).toArray()).length > 0;
  const current = exists ? await db.collection(SELL_REQUEST_COLLECTION).indexes() : [];
  const missing = missingIndexes(current);
  log(`Collection ${SELL_REQUEST_COLLECTION}: ${exists ? 'exists' : 'will be created'}`);
  log(`Indexes to create: ${missing.map(describeIndex).join(', ') || 'none'}`);

  const conflicting = missing.filter(({ options }) => current.some(index => index.name === options.name));
  if (conflicting.length > 0) {
    log(`Stopped: another definition already uses ${conflicting.map(describeIndex).join(', ')}. Nothing was written.`);
    return { exitCode: 1 };
  }
  if (!apply) {
    log('Dry run only: nothing was written.');
    return { exitCode: 0 };
  }

  if (!exists) await db.createCollection(SELL_REQUEST_COLLECTION);
  for (const { key, options } of missing) {
    await db.collection(SELL_REQUEST_COLLECTION).createIndex(key, options);
    log(`  created ${options.name}`);
  }
  log('Done.');
  return { exitCode: 0 };
}

async function main() {
  const argv = process.argv.slice(2);
  const { errors } = parseArgs(argv);
  if (errors.length > 0) {
    errors.forEach(line => console.error(`ERROR ${line}`));
    process.exit(2);
  }
  await import('dotenv/config'); // only when run as a script, so importing this file (tests) never reads .env
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not defined. Check your .env file.');
    process.exit(2);
  }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
  try {
    ({ exitCode: process.exitCode } = await runSetup({ argv, db: mongoose.connection.db }));
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('Sell request setup failed:', error.message);
    process.exit(1);
  });
}
