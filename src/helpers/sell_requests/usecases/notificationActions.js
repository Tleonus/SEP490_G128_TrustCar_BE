/**
 * @file helpers/sell_requests/usecases/notificationActions.js
 * @description What the showroom did on the customer's requests, newest first. The history of the
 * requests is the only source, so a notification can never disagree with the request.
 */

import { DECISION_ACTIONS } from '../domain/decision.js';
import { SellRequestAction as Action } from '../domain/status.js';
import { isPurchaseNews } from '../../purchase_requests/purchaseNews.js';

export const MAX_NOTIFICATIONS = 20;
const announced = new Set([
  Action.CLAIM, Action.QUOTE, Action.REJECT, Action.OFFER, Action.MISS_VISIT, Action.APPROVE_PURCHASE, Action.APPROVE_CONTRACT,
  Action.RECORD_PAYMENT, Action.VOID_PAYMENT, Action.APPROVE_HANDOVER, Action.RETURN_CAR, Action.STOP_CONTRACT,
  Action.DELAY_INSPECTION, Action.CANCEL_DECISION,
]);
const recordedForCustomer = new Set(DECISION_ACTIONS);
/** The customer needs no news of an answer they gave themselves. */
const isNews = ({ action, actorRole }) => (
  announced.has(action) || (recordedForCustomer.has(action) && actorRole !== 'CUSTOMER')
);

const newestFirst = (a, b) => b.at.localeCompare(a.at);

function newsOf(kind, records, isAnnounced) {
  return records.flatMap(({ id, code, history, notificationsReadAt = '' }) => history
    .filter(isAnnounced)
    .map(({ action, at }) => ({ kind, requestId: id, code, event: action, at, unread: at > (notificationsReadAt ?? '') })));
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-177
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-183
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-189
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-030
 */
export function notificationsOf(records, purchases = []) {
  const all = [...newsOf('SELL', records, isNews), ...newsOf('PURCHASE', purchases, isPurchaseNews)].sort(newestFirst);
  return { items: all.slice(0, MAX_NOTIFICATIONS), unreadCount: all.filter(({ unread }) => unread).length };
}

/** The bell of requests to sell must keep working while purchase requests cannot be read. */
async function purchasesOrNone(work) {
  try {
    return await work() ?? [];
  } catch (error) {
    console.error(`Purchase notifications are unavailable: ${error?.name ?? 'Error'}`);
    return [];
  }
}

/** @param {{ sellRequests: object, purchaseRequests?: () => object|null, now: () => number }} ports */
export function createNotificationActions({ sellRequests, purchaseRequests = () => null, now }) {
  async function read(actor) {
    const [records, purchases] = await Promise.all([
      sellRequests.listLatestByOwner(actor.customerId, MAX_NOTIFICATIONS),
      purchasesOrNone(() => purchaseRequests()?.listLatestByOwner(actor.customerId, MAX_NOTIFICATIONS)),
    ]);
    return notificationsOf(records, purchases);
  }

  return {
    notifications: read,

    /**
     * `until` is the newest notification on the customer's screen; later ones stay unread.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-178
     */
    async readNotifications(actor, { until }) {
      const at = new Date(Math.min(Date.parse(until), now())).toISOString();
      await Promise.all([
        sellRequests.markNotificationsRead(actor.customerId, at),
        purchasesOrNone(() => purchaseRequests()?.markNotificationsRead(actor.customerId, at)),
      ]);
      return read(actor);
    },
  };
}
