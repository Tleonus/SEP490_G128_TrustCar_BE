/**
 * @file helpers/purchase_requests/usecases/submitPurchase.js
 * @description Creates a purchase request together with its showroom visit: both or neither.
 */

import { duplicateOf } from '../../../repositories/purchase_requests/purchaseRequestRepository.js';
import { hashJson } from '../../../repositories/requestDocuments.js';
import { runDepositAtomic } from '../../../utils/depositTransaction.js';
import { CarStatus } from '../../../constants/appConstants.js';
import { SystemMessages as MSG } from '../../../constants/systemMessages.js';
import { fail } from '../../appointments/appointmentErrors.js';
import { PurchaseAction, purchaseError, PurchaseStatus } from '../domain/status.js';
import { historyEntry } from '../history.js';
import { readPurchase } from '../input.js';

export const MAX_REQUESTS_PER_DAY = 10;
const dayMs = 86400000;
const MAX_CODE_TRIES = 3;

const carSnapshot = car => ({
  vehicleCode: car.vehicleCode, title: [car.make, car.model, car.variant, car.year].filter(Boolean).join(' '), priceVnd: car.price,
  imageUrl: (car.images?.find(image => image.isPrimary) ?? car.images?.[0])?.url ?? null,
});

function readVisitTime(value) {
  const at = new Date(value ?? '');
  if (Number.isNaN(at.getTime())) throw purchaseError('VALIDATION_ERROR', [{ field: 'scheduledAt', message: 'Vui lòng chọn giờ xem xe.' }]);
  return at;
}

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-001
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-003
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-004
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-005
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-006
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-007
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-035
 * @param {{ store: object, visits: object, findCar: (key: string) => Promise<object|null>, nameOf: (userId: string) => Promise<string|null>, now: () => number }} ports
 */
export function createSubmitPurchase({ store, visits, findCar, nameOf, now }) {
  /** `actor` is who submits; `customerId` is whose request it is. */
  return async function submitPurchase({ actor, customerId, byStaff }, command) {
    const { requestRef, carId, scheduledAt = null } = command;
    const input = readPurchase(command);
    const scope = { ownerId: customerId, requestRef };
    const hash = hashJson({ carId, scheduledAt, ...input });
    const receipt = record => {
      if (record.payloadHash !== hash) throw purchaseError('PURCHASE_REFERENCE_CONFLICT');
      return { record, created: false };
    };

    const prior = await store.findByReference(scope);
    if (prior) return receipt(prior);
    const asOf = new Date(now());
    if (!byStaff && await store.countSince(customerId, new Date(asOf - dayMs).toISOString()) >= MAX_REQUESTS_PER_DAY) {
      throw purchaseError('PURCHASE_LIMIT_REACHED');
    }
    const car = await findCar(carId);
    if (!car || car.isActive === false || car.status !== CarStatus.AVAILABLE) throw fail(MSG.MSG84);

    let saved = null;
    const save = async (session, row) => {
      const handler = row.assignedTo ? { id: String(row.assignedTo), name: await nameOf(String(row.assignedTo)) } : null;
      const status = byStaff ? PurchaseStatus.DEPOSIT_OFFERED : PurchaseStatus.SUBMITTED;
      const action = byStaff ? PurchaseAction.CREATE_FOR_CUSTOMER : PurchaseAction.SUBMIT;
      saved = await store.insert(scope, {
        payloadHash: hash, status, ...input, carId: String(car._id), car: carSnapshot(car),
        appointmentId: String(row._id), scheduledAt: new Date(row.scheduledAt).toISOString(), handler,
        depositChoice: null, depositId: null, depositState: null, reviewRequired: false, policySlips: [],
        createdBy: { id: actor.id, role: actor.role }, createdAt: asOf.toISOString(), updatedAt: asOf.toISOString(),
        history: [historyEntry({ action, actor, at: asOf, to: status })],
      }, session);
    };
    const visitTime = scheduledAt && readVisitTime(scheduledAt);
    const attempt = async () => {
      const open = await visits.findOpen(customerId, car._id, asOf);
      if (open) {
        await runDepositAtomic(async session => save(session, await visits.hold(session, open, { staffId: byStaff ? actor.id : null, now: asOf })));
        if (byStaff && open.status === 'PENDING') await visits.logConfirmed([open], actor.id);
        return;
      }
      await visits.book({
        userId: actor.id, customerId, carId: car._id, scheduledAt: visitTime || readVisitTime(null), notes: input.note, byStaff, now: asOf, after: save,
      });
    };

    for (let tries = 1; ; tries += 1) {
      try {
        await attempt();
        return { record: saved, created: true };
      } catch (error) {
        const winner = await store.findByReference(scope);
        if (winner) return receipt(winner);
        const duplicate = duplicateOf(error);
        if (duplicate === 'OPEN_REQUEST') throw purchaseError('PURCHASE_ALREADY_OPEN');
        if (duplicate !== 'CODE' || tries === MAX_CODE_TRIES) throw error;
      }
    }
  };
}
