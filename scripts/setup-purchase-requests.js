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

import { runAsScript, setupCollections } from './helpers/collectionSetup.js';
import {
  DEPOSIT_PURCHASE_INDEXES, PURCHASE_REQUEST_COLLECTION, PURCHASE_REQUEST_INDEXES,
} from '../src/migrations/purchaseRequestIndexes.js';

const targets = [
  { name: PURCHASE_REQUEST_COLLECTION, definitions: PURCHASE_REQUEST_INDEXES },
  { name: 'deposits', definitions: DEPOSIT_PURCHASE_INDEXES },
];

export const runSetup = input => setupCollections({ ...input, targets });

await runAsScript(import.meta.url, 'Purchase request setup', runSetup);
