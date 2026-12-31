/**
 * @file repositories/purchase_requests/purchaseRequestRepository.js
 * @description Stores each purchase request as one document in a native MongoDB collection. Every
 * change is one guarded write with its history entry. This adapter never creates a collection or
 * an index and never deletes.
 */

import { createHash, randomInt } from 'node:crypto';
import { DepositState, isOpenStatus, purchaseError } from '../../helpers/purchase_requests/domain/status.js';
import { missingFrom, PURCHASE_REQUEST_INDEXES } from '../../migrations/purchaseRequestIndexes.js';

const afterWrite = { returnDocument: 'after', includeResultMetadata: false };
const readBudgetMs = 2000;
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const inSession = session => (session ? { session } : {});

/** Random, so a code never tells how many requests the showroom receives. */
const randomCode = () => `MX-${Array.from({ length: 8 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('')}`;

const requestId = ({ ownerId, requestRef }) => {
  if (!isId(ownerId) || !isId(requestRef)) throw new TypeError('Invalid purchase request scope.');
  return createHash('sha256').update(JSON.stringify([ownerId, requestRef])).digest('hex');
};

function toRequest(record) {
  if (!record) return null;
  const { _id, ...fields } = record;
  return { ...fields, id: _id };
}

/** Which unique rule an insert broke, or null when the error is something else. */
export function duplicateOf(error) {
  if (error?.code !== 11000) return null;
  const pattern = error.keyPattern ?? {};
  if (pattern.code) return 'CODE';
  if (pattern.ownerId && pattern.carId) return 'OPEN_REQUEST';
  return pattern._id ? 'REFERENCE' : null;
}

export function createPurchaseRequestRepository({ requests, makeCode = randomCode }) {
  if (typeof requests?.findOneAndUpdate !== 'function') throw new TypeError('A purchase request collection is required.');
  let ready = false;

  async function findPage(filter, { page, limit }) {
    const [rows, total] = await Promise.all([
      requests.find(filter, {
        sort: { createdAt: -1, _id: -1 }, skip: (page - 1) * limit, limit, maxTimeMS: readBudgetMs,
      }).toArray(),
      requests.countDocuments(filter, { maxTimeMS: readBudgetMs }),
    ]);
    return { items: rows.map(toRequest), total };
  }
  const findAll = async (filter, options = {}) => (await requests.find(filter, options).toArray()).map(toRequest);

  return {
    /**
     * Without the unique indexes one customer could open two requests for one car.
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-004
     */
    async assertReady() {
      if (ready) return;
      const existing = await requests.indexes().catch(() => []);
      if (missingFrom(PURCHASE_REQUEST_INDEXES, existing).some(({ options }) => options.unique)) {
        console.error('Purchase requests are not set up. Run: npm run setup:purchase-requests');
        throw purchaseError('PURCHASE_UNAVAILABLE');
      }
      ready = true;
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-005 */
    findByReference: async scope => toRequest(await requests.findOne({ _id: requestId(scope) })),

    /** Runs in the transaction that books the visit; see `duplicateOf` for what it can throw. */
    async insert(scope, data, session = null) {
      const record = { _id: requestId(scope), ...scope, ...data, code: makeCode(), open: isOpenStatus(data.status), version: 1 };
      await requests.insertOne(record, inSession(session));
      return toRequest(record);
    },

    countSince: (ownerId, since) => requests.countDocuments({ ownerId, createdAt: { $gte: since } }, { maxTimeMS: readBudgetMs }),
    findById: async (id, session = null) => toRequest(await requests.findOne({ _id: id }, inSession(session))),
    findByOwner: async (id, ownerId) => (
      isId(id) && isId(ownerId) ? toRequest(await requests.findOne({ _id: id, ownerId })) : null
    ),
    listByOwner: (ownerId, paging) => findPage({ ownerId }, paging),
    listLatestByOwner: (ownerId, limit) => findAll({ ownerId }, { sort: { updatedAt: -1, _id: -1 }, limit, maxTimeMS: readBudgetMs }),

    /** Sales staff see their own requests and the ones nobody handles; a Manager passes no viewer. */
    listForStaff: ({ status, handlerId, viewerId }, paging) => findPage({
      ...(status ? { status } : {}), ...(handlerId ? { 'handler.id': handlerId } : {}),
      ...(viewerId ? { 'handler.id': { $in: [viewerId, null] } } : {}),
    }, paging),

    findOpenByAppointments: (appointmentIds, session = null) => (
      findAll({ appointmentId: { $in: appointmentIds }, open: true }, inSession(session))
    ),

    /**
     * Open requests of other customers once a deposit on the car is paid. One that still has
     * money to give back stays, so it is not lost from sight.
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-023
     */
    findRivals: (carId, ownerId) => findAll({
      carId, open: true, ownerId: { $ne: ownerId }, depositState: { $nin: [DepositState.PAID, DepositState.REFUND_PENDING] },
    }),

    /** Reading is not a change of the request, so its version stays the same. */
    async markNotificationsRead(ownerId, until) {
      if (!isId(ownerId)) throw new TypeError('Invalid purchase request scope.');
      await requests.updateMany({ ownerId }, { $max: { notificationsReadAt: until } });
    },

    /**
     * Applies one change when the record is still the version the caller read, together with its
     * history entry. Returns null when someone else changed it first.
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-026
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-027
     */
    async updateIfCurrent({ id, version }, { set = {}, slip = null, history }, session = null) {
      if (!history?.at) throw new TypeError('A history entry is required.');
      const fields = set.status ? { ...set, open: isOpenStatus(set.status) } : set;
      return toRequest(await requests.findOneAndUpdate({ _id: id, version }, {
        $set: { ...fields, updatedAt: history.at },
        $push: { history, ...(slip ? { policySlips: slip } : {}) },
        $inc: { version: 1 },
      }, { ...afterWrite, ...inSession(session) }));
    },
  };
}
