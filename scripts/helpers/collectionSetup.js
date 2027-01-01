/**
 * @file scripts/helpers/collectionSetup.js
 * @description Creates missing collections and indexes, for the setup scripts of this folder. A
 * dry run is the default, and applying needs the name of the connected database. Nothing is ever
 * changed or dropped.
 */

import mongoose from 'mongoose';
import { pathToFileURL } from 'url';
import { matchesDefinition } from '../../src/migrations/sellRequestIndexes.js';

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

async function inspect(db, { name, definitions }) {
  const exists = (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
  const current = exists ? await db.collection(name).indexes() : [];
  const missing = definitions.filter(definition => !current.some(index => matchesDefinition(index, definition)));
  const conflicting = missing.filter(({ options, key }) => current.some(index => (
    index.name === options.name || JSON.stringify(index.key) === JSON.stringify(key)
  )));
  return { name, exists, missing, conflicting };
}

/**
 * Nothing here connects: the caller passes the database.
 * @param {{ argv: string[], db: object, targets: Array<{ name: string, definitions: object[] }>, log?: (line: string) => void }} input
 * @returns {Promise<{ exitCode: 0|1|2 }>}
 */
export async function setupCollections({ argv, db, targets, log = console.log }) {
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
  for (const target of targets) plans.push(await inspect(db, target));
  for (const { name, exists, missing } of plans) {
    log(`Collection ${name}: ${exists ? 'exists' : 'will be created'}`);
    log(`Indexes to create: ${missing.map(describeIndex).join(', ') || 'none'}`);
  }
  const conflicting = plans.flatMap(plan => plan.conflicting);
  if (conflicting.length > 0) {
    log(`Stopped: another definition already uses ${conflicting.map(describeIndex).join(', ')}. Nothing was written.`);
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

async function connectAndRun(runSetup) {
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

/** Runs `runSetup` against MONGODB_URI when the file `url` is the script being started. */
export async function runAsScript(url, label, runSetup) {
  if (!process.argv[1] || url !== pathToFileURL(process.argv[1]).href) return;
  try {
    await connectAndRun(runSetup);
  } catch (error) {
    console.error(`${label} failed:`, error.message);
    process.exit(1);
  }
}
