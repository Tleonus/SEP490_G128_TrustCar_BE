/**
 * @file repositories/purchase_requests/runtimePurchaseRequests.js
 * @description The purchase requests of the connected database, for the API and for the deposit and
 * appointment flows that keep them in step.
 */

import mongoose from 'mongoose';
import { purchaseError } from '../../helpers/purchase_requests/domain/status.js';
import { PURCHASE_REQUEST_COLLECTION } from '../../migrations/purchaseRequestIndexes.js';
import { createPurchaseRequestRepository } from './purchaseRequestRepository.js';

let repository = null;
let replacement;

/** Tests hand in their own store; `undefined` goes back to the database. */
export const setPurchaseRequests = (value) => { replacement = value; };

function connected() {
  if (replacement !== undefined) return replacement;
  const { db, readyState } = mongoose.connection;
  if (readyState !== 1 || !db) return null;
  repository ??= createPurchaseRequestRepository({ requests: db.collection(PURCHASE_REQUEST_COLLECTION) });
  return repository;
}

/** For the API: refuses to work until the unique indexes exist. */
export async function getPurchaseRequests() {
  const store = connected();
  if (!store) throw purchaseError('PURCHASE_UNAVAILABLE');
  await store.assertReady();
  return store;
}

/** For flows that existed before purchase requests: null when there is no database to follow. */
export const findPurchaseRequests = () => connected();
