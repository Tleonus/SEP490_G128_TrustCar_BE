/**
 * @file helpers/purchase_requests/usecases/purchaseTools.js
 * @description What every use case on an existing purchase request needs: a checked read that also
 * repairs a missed follow-up, one guarded write with its history entry, and the parts of a view.
 */

import { computeDepositPolicy } from '../../../constants/depositConstants.js';
import { runDepositAtomic } from '../../../utils/depositTransaction.js';
import { followDeposit } from '../depositSync.js';
import { buildPolicy } from '../domain/policy.js';
import { DepositState, holdsMoney, isOpenStatus, nextStatus, PurchaseAction, purchaseError, PurchaseStatus } from '../domain/status.js';
import { historyEntry } from '../history.js';
import { followClosedVisits } from '../visitSync.js';

const OFFERING = [PurchaseStatus.DEPOSIT_OFFERED, PurchaseStatus.VISIT_READY];

/** @param {{ store: object, deposits: object, findCar: Function, findVisit: Function, showroom: Function, now: () => number }} ports */
export function createPurchaseTools({ store, deposits, findCar, findVisit, showroom, now }) {
  /**
   * The request as the deposit and the calendar say it is now.
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-020
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-028
   */
  async function refresh(record) {
    let changed = false;
    if (record.depositState === DepositState.PENDING) {
      const deposit = await deposits.findCurrent(record.depositId);
      if (deposit) changed = Boolean(await followDeposit(deposit, { now: new Date(now()) })) || deposit.closedNow;
    }
    if (isOpenStatus(record.status) && !holdsMoney(record)) {
      const visit = await findVisit(record.appointmentId);
      if (visit?.status === 'CANCELLED' && visit.isActive !== false) {
        await followClosedVisits([visit], { reason: visit.cancellationReason });
        changed = true;
      }
    }
    return changed ? store.findById(record.id) : record;
  }

  /** Whether the deposit policy can be read and accepted now. */
  const isOffering = record => OFFERING.includes(record.status) && !holdsMoney(record) && Date.parse(record.scheduledAt) > now();

  /** @ears .sdd/features/car-purchase/SPEC.md#REQ-013 */
  async function currentPolicy(record) {
    const [car, contact] = await Promise.all([findCar(record.carId), showroom()]);
    if (!car) return null;
    const amounts = computeDepositPolicy(car.price);
    return buildPolicy({
      car: { vehicleCode: record.car.vehicleCode, title: record.car.title, priceVnd: car.price },
      visitAt: new Date(record.scheduledAt), holdHours: amounts.holdHours, amounts, showroom: contact,
    });
  }

  return {
    refresh, currentPolicy,

    async partsOf(record, viewer) {
      const [offered, contact, stored] = await Promise.all([
        isOffering(record) ? currentPolicy(record) : null, showroom(),
        record.depositState ? deposits.view(record.depositId, viewer) : null,
      ]);
      return { offered, showroom: contact, deposit: stored?.view ?? null, agreement: stored?.agreement ?? null };
    },

    /** Someone else may have changed the request since it was opened. */
    requireCurrent(record, version) {
      if (record.version !== version) throw purchaseError('PURCHASE_STATE_CONFLICT');
    },

    async apply(record, { action, actor, set = {}, slip = null, reason = null, detail = null }, session = null) {
      const status = nextStatus(action, record);
      const updated = await store.updateIfCurrent(record, {
        set: { ...set, status }, slip,
        history: historyEntry({ action, actor, at: new Date(now()), from: record.status, to: status, reason, detail }),
      }, session);
      if (!updated) throw purchaseError('PURCHASE_STATE_CONFLICT');
      return updated;
    },

    atomic: runDepositAtomic,
    PurchaseAction,
  };
}
