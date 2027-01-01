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

import { runAsScript, setupCollections } from './helpers/collectionSetup.js';
import { SELL_REQUEST_COLLECTION, SELL_REQUEST_INDEXES } from '../src/migrations/sellRequestIndexes.js';

const targets = [{ name: SELL_REQUEST_COLLECTION, definitions: SELL_REQUEST_INDEXES }];

export const runSetup = input => setupCollections({ ...input, targets });

await runAsScript(import.meta.url, 'Sell request setup', runSetup);
