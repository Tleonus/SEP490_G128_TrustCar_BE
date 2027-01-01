/**
 * @file helpers/purchase_requests/usecases/staffActions.js
 * @description What sales staff and Managers do with purchase requests. Sales staff work on the
 * ones they handle and the ones nobody handles yet; a Manager works on all of them.
 */

import { randomUUID } from 'node:crypto';
import { Roles } from '../../../constants/appConstants.js';
import { CancelReasonCode } from '../../../constants/appointmentRules.js';
import { normalizeStaffCancel } from '../../appointments/appointmentInput.js';
import { cancelPurchase } from '../cancelPurchase.js';
import { nextStatus, PurchaseAction, purchaseError } from '../domain/status.js';
import { reasonOf } from '../input.js';
import { staffDetail, summary } from '../views.js';

export const PURCHASE_STAFF_ROLES = Object.freeze([Roles.SALES_STAFF, Roles.MANAGER]);
const MAX_SLIPS = 10;
const isManager = actor => actor.roles.includes(Roles.MANAGER);

/**
 * @param {{ store: object, visits: object, submitPurchase: Function, tools: object, depositActions: object,
 *   people: object, media: object, reassignVisit: Function, notify: Function, now: () => number }} ports
 */
export function createStaffPurchaseActions({
  store, visits, submitPurchase, tools, depositActions, people, media, reassignVisit, notify, now,
}) {
  /** @ears .sdd/features/car-purchase/SPEC.md#REQ-008 */
  async function read(actor, id) {
    const found = await store.findById(id);
    if (!found) throw purchaseError('PURCHASE_NOT_FOUND');
    const record = await tools.refresh(found);
    if (!isManager(actor) && record.handler && record.handler.id !== actor.id) throw purchaseError('FORBIDDEN');
    return record;
  }
  async function readCurrent(actor, id, version) {
    const record = await read(actor, id);
    tools.requireCurrent(record, version);
    return record;
  }
  async function view(actor, record) {
    const [parts, customer] = await Promise.all([tools.partsOf(record, { ...actor, staff: true }), people.customer(record.ownerId)]);
    return staffDetail(record, { ...parts, customer });
  }

  return {
    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-035 */
    async create(actor, { customerId, ...command }) {
      if (!await people.customerWithAccount(customerId)) throw purchaseError('CUSTOMER_NOT_FOUND');
      const { record, created } = await submitPurchase({ actor, customerId, byStaff: true }, command);
      if (created) notify({ record, event: PurchaseAction.CREATE_FOR_CUSTOMER });
      return { created, request: await view(actor, record) };
    },

    async list(actor, { status, mine, page, limit }) {
      const { items, total } = await store.listForStaff({
        status, handlerId: mine ? actor.id : null, viewerId: isManager(actor) ? null : actor.id,
      }, { page, limit });
      const names = await people.namesOf([...new Set(items.map(item => item.ownerId))]);
      return {
        items: items.map(item => ({ ...summary(item), customerName: names.get(item.ownerId) ?? null, reviewRequired: Boolean(item.reviewRequired) })), total,
      };
    },

    get: async (actor, id) => view(actor, await read(actor, id)),

    /**
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-009
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-011
     */
    async confirm(actor, id, { version }) {
      const record = await readCurrent(actor, id, version);
      nextStatus(PurchaseAction.CONFIRM, record);
      await visits.assertCarForSale(record.carId, record.ownerId, actor.id);
      let confirmed = [];
      let updated = null;
      await tools.atomic(async session => {
        const visit = await visits.confirm(session, record.appointmentId, { staffId: actor.id, now: new Date(now()) });
        confirmed = visit.confirmed;
        const handler = record.handler?.id === visit.assignedTo ? record.handler
          : { id: visit.assignedTo, name: await people.staffName(visit.assignedTo) };
        updated = await tools.apply(record, { action: PurchaseAction.CONFIRM, actor, set: { handler } }, session);
      });
      await visits.logConfirmed(confirmed, actor.id);
      notify({ record: updated, event: PurchaseAction.CONFIRM });
      return view(actor, updated);
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-010 */
    async cancel(actor, id, { version, reason }) {
      const record = await readCurrent(actor, id, version);
      const note = reasonOf(reason);
      const { record: updated, closedVisit } = await cancelPurchase({
        store, record, actor, reason: note, now: new Date(now()),
        visitReason: normalizeStaffCancel({ reasonCode: CancelReasonCode.CUSTOMER_CHANGED_MIND, reason: note.slice(0, 300) }),
      });
      if (closedVisit) await visits.logCancelled(closedVisit, actor.id);
      notify({ record: updated, event: PurchaseAction.CANCEL });
      return view(actor, updated);
    },

    /**
     * The visit and the request always have the same person, so the calendar's rules decide.
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-012
     */
    async reassign(actor, id, { version, assigneeId }) {
      if (!isManager(actor)) throw purchaseError('FORBIDDEN');
      const record = await readCurrent(actor, id, version);
      nextStatus(PurchaseAction.REASSIGN, record);
      await reassignVisit({ id: record.appointmentId, staffId: assigneeId, userId: actor.id, now: new Date(now()) });
      return view(actor, await store.findById(id));
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-036 */
    async addPolicySlip(actor, id, { version, policyVersion, bytes }) {
      const record = await readCurrent(actor, id, version);
      nextStatus(PurchaseAction.ADD_SLIP, record);
      if ((record.policySlips ?? []).length >= MAX_SLIPS) throw purchaseError('VALIDATION_ERROR', [{ field: 'file', message: `Tối đa ${MAX_SLIPS} ảnh.` }]);
      await depositActions.requirePolicy(record, policyVersion);
      const slipId = randomUUID();
      const stored = await media.put(slipId, bytes);
      const slip = { id: slipId, ...stored, policyVersion, uploadedAt: new Date(now()).toISOString(), uploadedBy: actor.id };
      try {
        return await view(actor, await tools.apply(record, { action: PurchaseAction.ADD_SLIP, actor, slip }));
      } catch (error) {
        await media.remove(stored).catch(() => {});
        throw error;
      }
    },

    async readPolicySlip(actor, id, slipId, size) {
      const record = await read(actor, id);
      const slip = record.policySlips?.find(item => item.id === slipId);
      if (!slip) throw purchaseError('PURCHASE_NOT_FOUND');
      return media.read(slip, size);
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-036 */
    async startDeposit(actor, id, input) {
      const record = await readCurrent(actor, id, input.version);
      const slip = record.policySlips?.findLast(item => item.policyVersion === input.policyVersion);
      if (!slip) throw purchaseError('POLICY_SLIP_REQUIRED');
      const customer = await people.accountOf(record.ownerId);
      if (!customer) throw purchaseError('CUSTOMER_NOT_FOUND');
      return view(actor, await depositActions.startDeposit({ record, actor, customer, input, slip }));
    },
  };
}
