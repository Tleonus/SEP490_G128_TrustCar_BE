/**
 * @file helpers/purchase_requests/visitSync.js
 * @description Keeps purchase requests in step with visits changed from the appointment screens.
 * Visits without a request pass through untouched.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-028
 */

import Appointment from '../../app/appointments/model.js';
import Deposit from '../../app/deposits/model.js';
import User from '../../app/users/model.js';
import { AUTO_CANCEL_PREFIX } from '../../constants/appointmentRules.js';
import { findPurchaseRequests } from '../../repositories/purchase_requests/runtimePurchaseRequests.js';
import { cancelPurchase } from './cancelPurchase.js';
import { assertDepositTime, paidHoldUntil, refundBaseAfterMove } from './domain/holdTime.js';
import { DepositState, holdsMoney, PurchaseAction, purchaseError } from './domain/status.js';
import { historyEntry, SYSTEM } from './history.js';

const idsOf = rows => rows.map(row => String(row._id));

async function openRequestsOf(rows, session = null) {
  const store = findPurchaseRequests();
  return { store, records: store && rows.length > 0 ? await store.findOpenByAppointments(idsOf(rows), session) : [] };
}

/** A visit whose deposit is paid cannot be cancelled from the calendar. */
export async function assertVisitMayClose(rows) {
  const { records } = await openRequestsOf(rows);
  if (records.some(holdsMoney)) throw purchaseError('PURCHASE_DEPOSIT_PAID');
}

/**
 * Cancels the requests of visits that were just cancelled. Never throws, because the visit is
 * already closed; a request missed here is caught when it is next opened.
 */
export async function followClosedVisits(rows, { actor = SYSTEM, reason = null } = {}) {
  try {
    const { store, records } = await openRequestsOf(rows);
    for (const record of records) {
      if (holdsMoney(record)) continue;
      const carGone = String(reason ?? '').startsWith(AUTO_CANCEL_PREFIX);
      const { record: closed } = await cancelPurchase({
        store, record, actor, visitReason: reason, detail: { cause: carGone ? 'CAR_UNAVAILABLE' : 'VISIT_CANCELLED' },
      });
      // The customer already gets the visit's own e-mail, except when the car went to somebody else.
      if (carGone) (await import('./purchaseMail.js')).notifyPurchase({ record: closed, event: PurchaseAction.CANCEL });
    }
  } catch (error) {
    console.error('Purchase requests of a cancelled visit were not updated:', error?.message);
  }
}

/**
 * Points requests to the new appointments of a moved visit, inside the transaction that moves it.
 * A visit with a paid deposit keeps the car to the end of its new day.
 * @param {object} session
 * @param {Array<{ from: object, to: object }>} moves  The old and the new row of each car.
 */
export async function followMovedVisit(session, moves, { actor, now }) {
  const { store, records } = await openRequestsOf(moves.map(({ from }) => from), session);
  for (const record of records) {
    const { to } = moves.find(move => String(move.from._id) === record.appointmentId);
    const visitAt = new Date(to.scheduledAt);
    // The unpaid policy names the old time: the customer pays or gives it up first.
    if (record.depositState === DepositState.PENDING) throw purchaseError('PURCHASE_STATE_CONFLICT');
    const paid = record.depositState === DepositState.PAID;
    if (paid) {
      assertDepositTime(now, visitAt);
      await Deposit.updateOne({ _id: record.depositId, holdActive: true }, { $set: { expiresAt: paidHoldUntil(visitAt) } }, { session });
    }
    const updated = await store.updateIfCurrent(record, {
      set: {
        appointmentId: String(to._id), scheduledAt: visitAt.toISOString(),
        ...(paid ? { refundBaseAt: refundBaseAfterMove(new Date(record.refundBaseAt), visitAt, now).toISOString() } : {}),
      },
      history: historyEntry({
        action: PurchaseAction.MOVE_VISIT, actor, at: now,
        from: record.status, to: record.status, detail: { from: record.scheduledAt, to: visitAt.toISOString() },
      }),
    }, session);
    if (!updated) throw purchaseError('PURCHASE_STATE_CONFLICT');
  }
}

/** The person of the visit is the person of the request. Never throws: the visit already changed. */
export async function followAssignee(rows, { userId = null, now = new Date() } = {}) {
  try {
    const { store, records } = await openRequestsOf(rows);
    if (records.length === 0) return;
    const current = await Appointment.find({ _id: { $in: idsOf(rows) } }).select('assignedTo').lean();
    for (const record of records) {
      const assigned = current.find(row => String(row._id) === record.appointmentId)?.assignedTo;
      if (!assigned || String(assigned) === record.handler?.id) continue;
      const [person] = await User.find({ _id: { $in: [assigned] } }).select('fullName').lean();
      const handler = { id: String(assigned), name: person?.fullName ?? null };
      await store.updateIfCurrent(record, {
        set: { handler },
        history: historyEntry({
          action: PurchaseAction.REASSIGN, actor: { id: userId && String(userId), role: 'STAFF' }, at: now,
          from: record.status, to: record.status, detail: { assigneeName: handler.name },
        }),
      });
    }
  } catch (error) {
    console.error('Purchase requests of a reassigned visit were not updated:', error?.message);
  }
}
