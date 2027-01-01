/**
 * @file helpers/appointments/appointmentReconcileService.js
 * @description Safety net behind the car hook: find open future appointments whose car is no
 * longer sellable and cancel them exactly like the hook would (same reason, log and e-mail).
 *
 * Why it exists: the hook in `carService` can be skipped (`inspectionService` changes a car's
 * status without it) or can fail silently (it must never block the car change). Staff opening
 * the visit list, confirming or moving a visit therefore re-checks the cars first. There is
 * no scheduler: the check runs only when somebody looks (Spec C25).
 *
 * Cost: two reads (open future rows, then the cars among them) and ZERO writes when nothing
 * needs cancelling (NFR-08). It never throws: a failure here must not break the page.
 *
 * Ref: .sdd/features/test-drive-booking/SPEC.md (REQ-021, REQ-027, C25, INV-9)
 */

import { CarStatus } from '../../constants/appConstants.js';
import { SystemMessages as MSG } from '../../constants/systemMessages.js';
import { fail } from './appointmentErrors.js';
import { DepositStatus } from '../../constants/depositConstants.js';
import { findHoldsOfCars } from '../../repositories/depositRepository.js';
import { findActiveCars, findBookableCars, findOpenFuture, findUnsellableCars } from './appointmentQueries.js';
import { releaseAppointmentsForCar } from './appointmentAutoCancelService.js';

/** The marker stored in the reason: the car's status, or REMOVED for an inactive (deleted) car. */
const statusMarker = (car) => (car.status !== CarStatus.AVAILABLE ? car.status : 'REMOVED');

/** The deposit behind each car, by car id; the one holding it now comes before an older sale. */
const holdsByCar = async (carIds) => {
  if (carIds.length === 0) return new Map();
  const holds = await findHoldsOfCars(carIds);
  holds.sort((a, b) => Number(a.holdActive) - Number(b.holdActive));
  return new Map(holds.map((hold) => [String(hold.carId), hold]));
};

/**
 * An unpaid deposit may still lapse, so it cancels nobody. A paid one keeps its customer's visit.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-022
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-023
 */
const releaseAll = async (cars, { userId, ipAddress }) => {
  const holds = await holdsByCar(cars.filter((car) => car.isActive).map((car) => car._id));
  let cancelled = 0;
  for (const car of cars) {
    const hold = holds.get(String(car._id));
    if (hold?.status === DepositStatus.PENDING_PAYMENT) continue;
    cancelled += await releaseAppointmentsForCar({
      carId: car._id, carStatus: statusMarker(car), userId, ipAddress, exceptCustomerId: hold?.customerId ?? null,
    });
  }
  return cancelled;
};

/**
 * Cancels every open future appointment whose car is not sellable.
 *
 * @ears .sdd/features/test-drive-booking/SPEC.md#REQ-027
 * @param {{ userId?: string|null, ipAddress?: string, now?: Date }} p
 * @returns {Promise<number>} Appointments cancelled (0 when nothing to do or on failure).
 */
export const reconcileOpenAppointments = async ({ userId = null, ipAddress, now = new Date() } = {}) => {
  try {
    const rows = await findOpenFuture(now);
    if (rows.length === 0) return 0;
    const carIds = [...new Set(rows.map((row) => String(row.car)))];
    return await releaseAll(await findUnsellableCars(carIds), { userId, ipAddress });
  } catch (error) {
    console.error('Appointment reconciliation failed:', error.message);
    return 0;
  }
};

/**
 * Same, limited to the given cars (used right before confirming or moving one visit).
 *
 * @param {{ carIds: string[], userId?: string|null, ipAddress?: string }} p
 * @returns {Promise<number>}
 */
export const reconcileCars = async ({ carIds, userId = null, ipAddress }) => {
  try {
    return await releaseAll(await findUnsellableCars(carIds), { userId, ipAddress });
  } catch (error) {
    console.error('Appointment reconciliation failed:', error.message);
    return 0;
  }
};

/**
 * REQ-021: every car must still be sellable. When one is not, the appointments of the
 * unsellable car(s) are cancelled first (reconciliation, with e-mail) and only then the
 * request is refused with 409 `APPOINTMENT_CAR_UNAVAILABLE`.
 *
 * @ears .sdd/features/test-drive-booking/SPEC.md#REQ-021
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-022
 * @param {Array<*>} carIds
 * @param {{ customerId?: *, userId?: string|null, ipAddress?: string }} [options]  `customerId`: a car
 *   held by this customer's own deposit still counts as sellable.
 * @returns {Promise<object[]>} The (lean) cars, all sellable.
 */
export const assertCarsSellable = async (carIds, { customerId = null, userId = null, ipAddress } = {}) => {
  const ids = [...new Set(carIds.map(String))];
  const sellable = await findBookableCars(ids);
  if (sellable.length === ids.length) return sellable;
  if (customerId) {
    const holds = await holdsByCar(ids);
    const forSale = new Set(sellable.map((car) => String(car._id)));
    const own = ids.filter((id) => !forSale.has(id) && holds.get(id)?.holdActive && String(holds.get(id).customerId) === String(customerId));
    const kept = own.length === 0 ? [] : await findActiveCars(own);
    if (sellable.length + kept.length === ids.length) return [...sellable, ...kept];
  }
  await reconcileCars({ carIds: ids, userId, ipAddress });
  throw fail(MSG.MSG84);
};

export default { reconcileOpenAppointments, reconcileCars, assertCarsSellable };
