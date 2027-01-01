/**
 * @file helpers/purchase_requests/purchaseNews.js
 * @description Which steps of a purchase request the customer is told about in the bell.
 */

import { PurchaseAction as Action } from './domain/status.js';

const announced = new Set([
  Action.CONFIRM, Action.CREATE_FOR_CUSTOMER, Action.CANCEL,
  Action.DEPOSIT_PAID, Action.DEPOSIT_ENDED, Action.DEPOSIT_REVIEW, Action.DEPOSIT_REFUNDED,
]);

/**
 * The customer needs no news of what they did themselves.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-030
 */
export const isPurchaseNews = ({ action, actorRole }) => announced.has(action) && actorRole !== 'CUSTOMER';
