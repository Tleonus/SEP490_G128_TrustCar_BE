/**
 * @file helpers/purchase_requests/rivals.js
 * @description Once a deposit on a car is paid, the visits and requests of other customers for
 * that car end, and each customer is told.
 */

import { AUTO_CANCEL_PREFIX } from '../../constants/appointmentRules.js';
import { findPurchaseRequests } from '../../repositories/purchase_requests/runtimePurchaseRequests.js';
import { releaseAppointmentsForCar } from '../appointments/appointmentAutoCancelService.js';
import { cancelPurchase } from './cancelPurchase.js';
import { PurchaseAction } from './domain/status.js';
import { SYSTEM } from './history.js';
import { notifyPurchase } from './purchaseMail.js';

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-023 */
export async function releaseRivals({ carId, customerId }) {
  const carStatus = 'RESERVED';
  await releaseAppointmentsForCar({ carId, carStatus, userId: null, exceptCustomerId: customerId });
  // Requests whose visit had already passed have no appointment left to close.
  const store = findPurchaseRequests();
  for (const record of await store?.findRivals(String(carId), String(customerId)) ?? []) {
    const { record: closed } = await cancelPurchase({
      store, record, actor: SYSTEM, visitReason: `${AUTO_CANCEL_PREFIX}${carStatus}`, detail: { cause: 'CAR_UNAVAILABLE' },
    });
    notifyPurchase({ record: closed, event: PurchaseAction.CANCEL });
  }
}
