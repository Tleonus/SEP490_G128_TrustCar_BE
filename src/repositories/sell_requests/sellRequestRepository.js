/**
 * @file repositories/sell_requests/sellRequestRepository.js
 * @description Stores each sell request as one document in a native MongoDB collection. Every
 * change is a single guarded write, so it either applies completely or not at all. This adapter
 * never creates a collection or an index and never deletes.
 */

import { createHash, randomInt } from 'node:crypto';
import { isOpenStatus, sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { ContractLocation, ContractVersionStatus } from '../../helpers/sell_requests/domain/contract.js';
import { missingIndexes } from '../../migrations/sellRequestIndexes.js';

const afterWrite = { returnDocument: 'after', includeResultMetadata: false };
const readBudgetMs = 2000;
const maxCodeAttempts = 3;
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();

/** Random, so a code never tells how many requests the showroom receives. */
const randomCode = () => `SR-${Array.from({ length: 8 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('')}`;

const requestId = ({ ownerId, requestRef }) => {
  if (!isId(ownerId) || !isId(requestRef)) throw new TypeError('Invalid sell request scope.');
  return createHash('sha256').update(JSON.stringify([ownerId, requestRef])).digest('hex');
};

/**
 * Delivery staff only reach cars kept at the showroom, whatever state they ask for. At most one
 * version of a contract is ever approved.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-114
 */
const deliveryScope = (statuses, status) => ({
  status: { $in: status ? statuses.filter(item => item === status) : [...statuses] },
  'contract.versions': { $elemMatch: { status: ContractVersionStatus.APPROVED, 'terms.location': ContractLocation.SHOWROOM } },
});

function toRequest(record) {
  if (!record) return null;
  const { _id, open: _open, ...fields } = record;
  return { ...fields, id: _id };
}

export function createSellRequestRepository({ requests, makeCode = randomCode }) {
  if (typeof requests?.findOneAndUpdate !== 'function') throw new TypeError('A sell request collection is required.');
  let ready = false;

  async function findPage(filter, { page, limit }, sort = { receivedAt: -1, _id: -1 }) {
    const [rows, total] = await Promise.all([
      requests.find(filter, {
        sort, skip: (page - 1) * limit, limit, maxTimeMS: readBudgetMs,
      }).toArray(),
      requests.countDocuments(filter, { maxTimeMS: readBudgetMs }),
    ]);
    return { items: rows.map(toRequest), total };
  }

  return {
    /** Without the unique indexes two open requests for one car could both be stored. */
    async assertReady() {
      if (ready) return;
      const existing = await requests.indexes().catch(() => []);
      if (missingIndexes(existing).some(({ options }) => options.unique)) {
        console.error('Sell requests are not set up. Run: npm run setup:sell-requests');
        throw sellRequestError('SELL_REQUEST_UNAVAILABLE');
      }
      ready = true;
    },

    async find(scope) {
      return toRequest(await requests.findOne({ _id: requestId(scope) }));
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-001
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-003
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-004
     */
    async createIfAbsent(scope, data) {
      const _id = requestId(scope);
      for (let attempt = 1; ; attempt += 1) {
        const record = { ...scope, ...data, code: makeCode(), open: isOpenStatus(data.status), version: 1 };
        try {
          return toRequest(await requests.findOneAndUpdate(
            { _id }, { $setOnInsert: record }, { ...afterWrite, upsert: true },
          ));
        } catch (error) {
          if (error?.code !== 11000) throw error;
          const winner = await requests.findOne({ _id });
          if (winner) return toRequest(winner);
          if (!error.keyPattern?.code) throw sellRequestError('SELL_REQUEST_ALREADY_OPEN');
          if (attempt === maxCodeAttempts) throw error;
        }
      }
    },

    async countSince(ownerId, since) {
      return requests.countDocuments({ ownerId, receivedAt: { $gte: since } }, { maxTimeMS: readBudgetMs });
    },

    async findById(id) {
      return toRequest(await requests.findOne({ _id: id }));
    },

    async findByOwner(id, ownerId) {
      if (!isId(id) || !isId(ownerId)) return null;
      return toRequest(await requests.findOne({ _id: id, ownerId }));
    },

    /**
     * The open requests made from these assessments. A corrected request still counts for the
     * assessment it was first sent with.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-180
     */
    async findOpenByAssessments(ownerId, assessmentIds) {
      if (!isId(ownerId) || !assessmentIds.every(isId)) throw new TypeError('Invalid sell request scope.');
      if (assessmentIds.length === 0) return [];
      const rows = await requests.find({
        ownerId, open: true,
        $or: ['input', 'firstInput'].map(field => ({ [`${field}.assessmentId`]: { $in: assessmentIds } })),
      }, {
        projection: { code: 1, 'input.assessmentId': 1, 'firstInput.assessmentId': 1 }, maxTimeMS: readBudgetMs,
      }).toArray();
      return rows.map(({ _id, code, input, firstInput }) => ({
        id: _id, code, assessmentIds: [input.assessmentId, firstInput?.assessmentId].filter(Boolean),
      }));
    },

    listByOwner: (ownerId, paging) => findPage({ ownerId }, paging),

    async listLatestByOwner(ownerId, limit) {
      const rows = await requests.find({ ownerId }, { sort: { updatedAt: -1, _id: -1 }, limit, maxTimeMS: readBudgetMs }).toArray();
      return rows.map(toRequest);
    },

    /**
     * Reading is not a change of the request, so its version stays the same.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-178
     */
    async markNotificationsRead(ownerId, until) {
      if (!isId(ownerId)) throw new TypeError('Invalid sell request scope.');
      await requests.updateMany({ ownerId }, { $max: { notificationsReadAt: until } });
    },

    /**
     * With `visitDay`, one day of visits in the order of the appointments.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-045
     */
    listForStaff: ({ status, assigneeId, contractHandlerId, handoverHandlerId, deliveryStatuses, visitDay }, paging) => findPage({
      ...(status ? { status } : {}), ...(assigneeId ? { 'assignee.id': assigneeId } : {}),
      ...(contractHandlerId ? { 'contract.handler.id': contractHandlerId } : {}),
      ...(handoverHandlerId ? { 'handover.handler.id': handoverHandlerId } : {}),
      ...(deliveryStatuses ? deliveryScope(deliveryStatuses, status) : {}),
      ...(visitDay ? { 'visit.scheduledAt': { $gte: visitDay.from, $lt: visitDay.to } } : {}),
    }, paging, visitDay ? { 'visit.scheduledAt': 1, _id: 1 } : undefined),

    /**
     * Applies one change when the record is still the version the caller read, together with its
     * history entry. Returns null when someone else changed it first. Photos of an unsent draft
     * pass `history: null` and their own time, because they are not a step of the request.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-030
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-031
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-191
     */
    async updateIfCurrent({ id, status, version }, { set = {}, quote = null, offer = null, history, at = history?.at }) {
      if (history === undefined || !at) throw new TypeError('A history entry is required.');
      const pushed = { ...(history ? { history } : {}), ...(quote ? { quotes: quote } : {}), ...(offer ? { offers: offer } : {}) };
      const fields = set.status ? { ...set, open: isOpenStatus(set.status) } : set;
      try {
        return toRequest(await requests.findOneAndUpdate({ _id: id, status, version }, {
          $set: { ...fields, updatedAt: at },
          ...(Object.keys(pushed).length > 0 ? { $push: pushed } : {}),
          $inc: { version: 1 },
        }, afterWrite));
      } catch (error) {
        // Only one open request per assessment: a request opened again can meet a newer one.
        if (error?.code === 11000) throw sellRequestError('SELL_REQUEST_ALREADY_OPEN');
        throw error;
      }
    },
  };
}
