/**
 * @file setup-purchase-requests.js
 * @description Creates the `purchase_requests` collection, its indexes, and the index of
 * `deposits.vnpayTxnRefs`.
 *
 * Usage (npm run setup:purchase-requests -- <flags>):
 *   (no flags) | --dry-run            read-only report; WRITES NOTHING (the default)
 *   --apply    --confirm-db=<name>    create what is missing
 *
 * Safety rules:
 *   - the target is MONGODB_URI; the connection string is never printed;
 *   - `--apply` refuses to run unless `--confirm-db` equals the database actually connected;
 *   - no document is read, changed or deleted, and an index is never dropped. Running it twice
 *     changes nothing;
 *   - an index that has the right name but another definition stops the script for a human.
 *
 * Exit codes: 0 done / report printed, 1 blocked or failed, 2 wrong usage (nothing was written).
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (REQ-004, REQ-031)
 */

import mongoose from 'mongoose';
import { pathToFileURL } from 'url';
import {
  DEPOSIT_PURCHASE_INDEXES, missingFrom, PURCHASE_REQUEST_COLLECTION, PURCHASE_REQUEST_INDEXES,
} from '../src/migrations/purchaseRequestIndexes.js';
import { parseArgs } from './setup-sell-requests.js';

const TARGETS = [
  { name: PURCHASE_REQUEST_COLLECTION, definitions: PURCHASE_REQUEST_INDEXES },
  { name: 'deposits', definitions: DEPOSIT_PURCHASE_INDEXES },
];
const describeIndex = ({ options }) => `${options.name}${options.unique ? ' (unique)' : ''}`;

async function inspect(db, { name, definitions }) {
  const exists = (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
  const current = exists ? await db.collection(name).indexes() : [];
  const missing = missingFrom(definitions, current);
  const conflicting = missing.filter(({ options, key }) => current.some(index => (
    index.name === options.name || JSON.stringify(index.key) === JSON.stringify(key)
  )));
  return { name, exists, missing, conflicting };
}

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

  const plans = [];
  for (const target of TARGETS) plans.push(await inspect(db, target));
  for (const { name, exists, missing } of plans) {
    log(`Collection ${name}: ${exists ? 'exists' : 'will be created'}`);
    log(`  indexes to create: ${missing.map(describeIndex).join(', ') || 'none'}`);
  }
  const conflicting = plans.flatMap(plan => plan.conflicting);
  if (conflicting.length > 0) {
    log(`Stopped: another definition already exists for ${conflicting.map(describeIndex).join(', ')}. Nothing was written.`);
    return { exitCode: 1 };
  }
  if (!apply) {
    log('Dry run only: nothing was written.');
    return { exitCode: 0 };
  }

  for (const { name, exists, missing } of plans) {
    if (!exists) await db.createCollection(name);
    for (const { key, options } of missing) {
      await db.collection(name).createIndex(key, options);
      log(`  created ${name}.${options.name}`);
    }
  }
  log('Done.');
  return { exitCode: 0 };
}

async function main() {
  const argv = process.argv.slice(2);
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
    console.error('Purchase request setup failed:', error.message);
    process.exit(1);
  });
}
