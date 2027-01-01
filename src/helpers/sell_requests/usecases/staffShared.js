/**
 * @file helpers/sell_requests/usecases/staffShared.js
 * @description What every staff use case needs: who may act on a request, one checked read, one
 * guarded write with its history entry, and the staff view of the result.
 */

import { Roles } from '../../../constants/appConstants.js';
import { nextStatus, SellRequestAction, sellRequestError } from '../domain/status.js';
import { isDeliveryRequest } from '../domain/handover.js';
import { normalizeNote } from '../domain/quote.js';
import { deliveryDetail } from '../handoverViews.js';
import { staffDetail } from '../views.js';

export const SELL_REQUEST_HANDLER_ROLES = Object.freeze([Roles.INSPECTOR_STAFF, Roles.MANAGER]);

/** Consignment contracts belong to sales, not to the inspector who checked the car. */
export const CONTRACT_HANDLER_ROLES = Object.freeze([Roles.SALES_STAFF, Roles.MANAGER]);

/** Taking the car in is a job of its own, apart from the appraisal and the contract. */
export const HANDOVER_HANDLER_ROLES = Object.freeze([Roles.DELIVERY_STAFF, Roles.MANAGER]);

export const isManager = actor => actor.roles.includes(Roles.MANAGER);
export const canHandle = roles => SELL_REQUEST_HANDLER_ROLES.some(role => roles.includes(role));
export const canContract = roles => CONTRACT_HANDLER_ROLES.some(role => roles.includes(role));
export const canReceive = roles => HANDOVER_HANDLER_ROLES.some(role => roles.includes(role));
/** Someone with another staff role as well keeps the view of that role. */
export const isDeliveryOnly = ({ roles }) => canReceive(roles) && !canHandle(roles) && !canContract(roles);
export const person = ({ id, name }) => ({ id, name: name ?? null });

export function requireManager(actor) {
  if (!isManager(actor)) throw sellRequestError('FORBIDDEN');
}

export function requireReason(value) {
  const reason = normalizeNote(value);
  if (!reason) throw sellRequestError('REASON_REQUIRED');
  return reason;
}

export function createStaffTools({ sellRequests, customers, now }) {
  async function read(id) {
    const record = await sellRequests.findById(id);
    if (!record) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return record;
  }

  const namesOf = records => customers.namesOf([...new Set(records.map(record => record.ownerId))]).catch(() => new Map());

  const nameOf = async record => (await namesOf([record])).get(record.ownerId) ?? null;

  /** Terms, scans and money stay with the person who handles the contract and the Manager. */
  const seesContract = (actor, record) => isManager(actor) || (
    canContract(actor.roles) && record.contract?.handler.id === actor.id
  );

  const handlesHandover = (actor, record) => isManager(actor) || (
    canReceive(actor.roles) && isDeliveryRequest(record) && record.handover?.handler.id === actor.id
  );

  /** The record is also open to delivery staff who did not take the job, and to the contract's handler. */
  const seesHandover = (actor, record) => (
    seesContract(actor, record) || (canReceive(actor.roles) && isDeliveryRequest(record))
  );

  /**
   * For delivery staff a request outside their work does not exist.
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-114
   */
  async function readFor(actor, id) {
    const record = await read(id);
    if (isDeliveryOnly(actor) && !isDeliveryRequest(record)) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return record;
  }

  /** Without `viewer` the contract and the handover are left out. */
  async function present(record, viewer = null) {
    if (viewer && isDeliveryOnly(viewer)) return deliveryDetail(record);
    return staffDetail(record, await nameOf(record), {
      now: now(),
      withContract: Boolean(viewer) && seesContract(viewer, record), withHandover: Boolean(viewer) && seesHandover(viewer, record),
    });
  }

  /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-029 */
  function requireHandler(actor, record) {
    if (!canHandle(actor.roles) || (record.assignee && !isManager(actor) && record.assignee.id !== actor.id)) {
      throw sellRequestError('FORBIDDEN');
    }
  }

  /** Permission, state and version are checked in one place, before any input is stored. */
  async function open(actor, id, action, version) {
    const record = await read(id);
    if (action !== SellRequestAction.CLAIM) requireHandler(actor, record);
    const status = nextStatus(action, record.status);
    if (record.version !== version) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return { record, status };
  }

  /**
   * The same single check for contracts. Only a Manager may act before someone has claimed one.
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-098
   */
  async function openContract(actor, id, action, version) {
    const record = await read(id);
    const claiming = action === SellRequestAction.CLAIM_CONTRACT;
    if (claiming ? !canContract(actor.roles) : !seesContract(actor, record)) throw sellRequestError('FORBIDDEN');
    const status = nextStatus(action, record.status);
    const needsContract = ![SellRequestAction.CLAIM_CONTRACT, SellRequestAction.REASSIGN_CONTRACT, SellRequestAction.STOP_CONTRACT].includes(action);
    if (record.version !== version || (needsContract && !record.contract)) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return { record, status };
  }

  /**
   * The same single check for the handover. Only a Manager may act before someone has claimed it.
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-121
   */
  async function openHandover(actor, id, action, version) {
    const record = await readFor(actor, id);
    const claiming = action === SellRequestAction.CLAIM_HANDOVER;
    if (claiming ? !canReceive(actor.roles) : !handlesHandover(actor, record)) throw sellRequestError('FORBIDDEN');
    const status = nextStatus(action, record.status);
    const needsHandover = ![SellRequestAction.CLAIM_HANDOVER, SellRequestAction.REASSIGN_HANDOVER].includes(action);
    if (record.version !== version || (needsHandover && !record.handover)) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return { record, status };
  }

  async function write(record, change) {
    const updated = await sellRequests.updateIfCurrent(record, change);
    if (!updated) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return updated;
  }

  function apply(actor, record, action, { set = {}, quote, offer, reason = null, detail = null, at, staffRole = Roles.INSPECTOR_STAFF }) {
    return write(record, { set, quote, offer, history: {
      at, action, actorId: actor.id, actorName: actor.name ?? null,
      actorRole: isManager(actor) ? Roles.MANAGER : staffRole,
      from: record.status, to: set.status ?? record.status, reason, detail,
    } });
  }

  const applyContract = (actor, record, action, change) => (
    apply(actor, record, action, { ...change, staffRole: Roles.SALES_STAFF })
  );

  const applyHandover = (actor, record, action, change) => (
    apply(actor, record, action, { ...change, staffRole: Roles.DELIVERY_STAFF })
  );

  const timestamp = () => new Date(now()).toISOString();

  return {
    read, readFor, namesOf, nameOf, seesContract, seesHandover, handlesHandover, present, requireHandler, open, openContract, openHandover,
    write, apply, applyContract, applyHandover, timestamp,
  };
}
