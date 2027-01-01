/**
 * @file helpers/purchase_requests/cancelPurchase.js
 * @description Ends a purchase request together with its visit and its unpaid deposit: all of them
 * or none. A deposit paid at the very same moment wins, and the request stays.
 */

import { AppointmentStatus } from '../../constants/appConstants.js';
import { runDepositAtomic } from '../../utils/depositTransaction.js';
import { closeRowInTransaction } from '../appointments/appointmentRelease.js';
import { DepositState, nextStatus, PurchaseAction, purchaseError } from './domain/status.js';
import { historyEntry } from './history.js';

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-010
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-025
 * @param {{ store: object, record: object, actor: object, reason?: string|null, visitReason?: string|null,
 *   detail?: object|null, now?: Date }} input  `visitReason` is what the appointment stores.
 * @returns {Promise<{ record: object, closedVisit: object|null }>} `closedVisit` is the visit as it was before.
 */
export async function cancelPurchase({ store, record, actor, reason = null, visitReason = null, detail = null, now = new Date() }) {
  const status = nextStatus(PurchaseAction.CANCEL, record);
  let result = null;
  const work = async (session) => {
    const updated = await store.updateIfCurrent(record, {
      set: { status, depositState: record.depositState === DepositState.PENDING ? null : record.depositState ?? null },
      history: historyEntry({ action: PurchaseAction.CANCEL, actor, at: now, from: record.status, to: status, reason, detail }),
    }, session);
    if (!updated) throw purchaseError('PURCHASE_STATE_CONFLICT');
    const closedVisit = await closeRowInTransaction(session, { _id: record.appointmentId }, {
      status: AppointmentStatus.CANCELLED, cancellationReason: visitReason, updatedBy: actor.id ?? null,
    });
    result = { record: updated, closedVisit };
  };

  if (record.depositState === DepositState.PENDING) {
    const { closeUnpaidDeposit } = await import('../../app/deposits/service.js');
    const closed = await closeUnpaidDeposit({ depositId: record.depositId, actor, reason: reason ?? 'Đơn mua đã hủy.', also: work });
    if (!closed) throw purchaseError('PURCHASE_STATE_CONFLICT');
  } else {
    await runDepositAtomic(work);
  }
  return result;
}
