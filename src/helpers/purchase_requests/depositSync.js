/**
 * @file helpers/purchase_requests/depositSync.js
 * @description Keeps a purchase request in step with its deposit. Called by the deposit and VNPay
 * services; deposits without a request pass through untouched.
 */

import { findPurchaseRequests } from '../../repositories/purchase_requests/runtimePurchaseRequests.js';
import { changeForDeposit } from './domain/depositChange.js';
import { paidHoldUntil } from './domain/holdTime.js';
import { actorOf, historyEntry } from './history.js';

const MAX_TRIES = 3;

/**
 * Writes the deposit's new state on its request, in the same transaction when there is one.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-017
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-020
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-024
 * @returns {Promise<{ record: object, event: string }|null>} for `announceDeposit`, after the commit.
 */
export async function followDeposit(deposit, { session = null, now = new Date(), user = null } = {}) {
  const store = deposit?.purchaseRequestId ? findPurchaseRequests() : null;
  if (!store) return null;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    const record = await store.findById(deposit.purchaseRequestId, session);
    const change = changeForDeposit(record, deposit, now);
    if (!change) return null;
    const { action, set } = change;
    const updated = await store.updateIfCurrent(record, {
      set, history: historyEntry({ action, actor: actorOf(user), at: now, from: record.status, to: set.status ?? record.status }),
    }, session);
    if (updated) return { record: updated, event: action };
  }
  throw new Error('The purchase request kept changing while following its deposit.');
}

/**
 * How long a paid deposit keeps the car: to the end of the visit day for a purchase request.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-021
 * @returns {Promise<Date|null>} null for a deposit without a request.
 */
export async function paidHoldOf(deposit, session = null) {
  const store = deposit?.purchaseRequestId ? findPurchaseRequests() : null;
  const record = await store?.findById(deposit.purchaseRequestId, session);
  return record ? paidHoldUntil(new Date(record.scheduledAt)) : null;
}

/**
 * E-mails, and what a paid deposit means for the other customers of the car. Never throws: the
 * money is already recorded, and the visit list repeats the clean-up whenever staff open it.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-023
 */
export async function announceDeposit(deposit, followed, { paid = false } = {}) {
  try {
    if (paid) {
      const { releaseRivals } = await import('./rivals.js');
      await releaseRivals(deposit);
    }
    if (followed) {
      const { notifyPurchase } = await import('./purchaseMail.js');
      notifyPurchase(followed);
    }
  } catch (error) {
    console.error('Purchase follow-up failed:', error?.message);
  }
}
