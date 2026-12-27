/**
 * @file helpers/sell_requests/usecases/staffShared.js
 * @description What every staff use case needs: who may act on a request, one checked read, one
 * guarded write with its history entry, and the staff view of the result.
 */

import { Roles } from '../../../constants/appConstants.js';
import { nextStatus, SellRequestAction, sellRequestError } from '../domain/status.js';
import { staffDetail } from '../views.js';

export const SELL_REQUEST_HANDLER_ROLES = Object.freeze([Roles.INSPECTOR_STAFF, Roles.MANAGER]);

export const isManager = actor => actor.roles.includes(Roles.MANAGER);
export const canHandle = roles => SELL_REQUEST_HANDLER_ROLES.some(role => roles.includes(role));
export const person = ({ id, name }) => ({ id, name: name ?? null });

export function createStaffTools({ sellRequests, customers, now }) {
  async function read(id) {
    const record = await sellRequests.findById(id);
    if (!record) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return record;
  }

  const namesOf = records => customers.namesOf([...new Set(records.map(record => record.ownerId))]).catch(() => new Map());

  async function present(record) {
    return staffDetail(record, (await namesOf([record])).get(record.ownerId) ?? null);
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

  async function write(record, change) {
    const updated = await sellRequests.updateIfCurrent(record, change);
    if (!updated) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return updated;
  }

  function apply(actor, record, action, { set = {}, quote, offer, reason = null, detail = null, at }) {
    return write(record, { set, quote, offer, history: {
      at, action, actorId: actor.id, actorName: actor.name ?? null,
      actorRole: isManager(actor) ? Roles.MANAGER : Roles.INSPECTOR_STAFF,
      from: record.status, to: set.status ?? record.status, reason, detail,
    } });
  }

  const timestamp = () => new Date(now()).toISOString();

  return { read, namesOf, present, open, write, apply, timestamp };
}
