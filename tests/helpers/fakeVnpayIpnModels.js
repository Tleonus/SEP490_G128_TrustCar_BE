/**
 * @file fakeVnpayIpnModels.js
 * @description KAN-99 — in-memory stand-ins for Deposit, VnpayIpnLog and
 * ActivityLog so the IPN pipeline can be driven without a real MongoDB.
 *
 * Only the methods actually called by src/app/vnpay/service.js are
 * mocked. The real Mongoose models remain the ones imported by the service —
 * jest.spyOn replaces the method implementations in place.
 */

import { jest } from '@jest/globals';
import Deposit from '../../src/app/deposits/model.js';
import VnpayIpnLog from '../../src/app/vnpay/model.js';
import ActivityLog from '../../src/app/activity_logs/model.js';

const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

/**
 * Attach fake implementations and return control handles.
 *
 * @returns {{
 *   deposits: object[],
 *   ipnLogs: object[],
 *   activityLogs: object[],
 *   addDeposit: (doc: object) => object,
 *   reset: () => void,
 * }}
 */
export const setupVnpayFakes = () => {
  const deposits = [];
  const ipnLogs = [];
  const activityLogs = [];

  const same = (value, expected) => String(value ?? null) === String(expected ?? null);
  const valuesOf = (d, key) => {
    const [field, inner] = key.split('.');
    const value = d[field];
    if (!Array.isArray(value)) return [value];
    return inner ? value.map((item) => item[inner]) : value;
  };
  const matchesDeposit = (d, filter = {}) => Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return cond.some((item) => matchesDeposit(d, item));
    const values = valuesOf(d, key);
    if (cond?.$in) return values.some((value) => cond.$in.some((c) => same(value, c)));
    if (cond && '$ne' in Object(cond)) return !values.some((value) => same(value, cond.$ne));
    return values.some((value) => same(value, cond));
  });

  // ── Deposit ────────────────────────────────────────────────────────────
  jest.spyOn(Deposit, 'findOne').mockImplementation((filter) => ({
    lean: async () => {
      const row = deposits.find((d) => matchesDeposit(d, filter));
      return row ? clone(row) : null;
    },
  }));

  jest.spyOn(Deposit, 'findOneAndUpdate').mockImplementation((filter, update) => ({
    lean: async () => {
      const idx = deposits.findIndex((d) => matchesDeposit(d, filter));
      if (idx < 0) return null;
      const row = deposits[idx];
      const next = { ...row, ...(update.$set || {}) };
      for (const [field, item] of Object.entries(update.$push || {})) next[field] = [...(row[field] || []), item];
      deposits[idx] = next;
      return clone(next);
    },
  }));

  jest.spyOn(Deposit, 'updateOne').mockImplementation(async (filter, update) => {
    const idx = deposits.findIndex((d) => matchesDeposit(d, filter));
    if (idx < 0) return { matchedCount: 0, modifiedCount: 0 };
    const row = deposits[idx];
    deposits[idx] = { ...row, ...(update.$set || {}) };
    if (update.$push?.history) {
      deposits[idx].history = [...(row.history || []), update.$push.history];
    }
    return { matchedCount: 1, modifiedCount: 1 };
  });

  // ── VnpayIpnLog ────────────────────────────────────────────────────────
  jest.spyOn(VnpayIpnLog, 'create').mockImplementation(async (doc) => {
    // Enforce the unique partial index — matches VnpayIpnLog model's
    // `outcome:'APPLIED'` partial filter. See model docstring.
    if (doc.outcome === 'APPLIED' && doc.vnpTxnRef && doc.vnpTransactionNo) {
      const exists = ipnLogs.some((l) => l.outcome === 'APPLIED'
        && l.vnpTxnRef === doc.vnpTxnRef
        && l.vnpTransactionNo === doc.vnpTransactionNo);
      if (exists) {
        const error = new Error('E11000 duplicate key');
        error.code = 11000;
        throw error;
      }
    }
    const row = { _id: `log-${ipnLogs.length + 1}`, receivedAt: new Date(), ...doc };
    ipnLogs.push(row);
    return row;
  });

  jest.spyOn(VnpayIpnLog, 'findOne').mockImplementation((filter) => ({
    lean: async () => {
      const row = ipnLogs.find((l) => {
        return Object.entries(filter).every(([k, v]) => {
          const lv = l[k];
          // Boolean compare so {verifiedSignature: true} matches booleans.
          if (typeof v === 'boolean') return Boolean(lv) === v;
          if (v?.$ne) return lv !== v.$ne;
          return String(lv) === String(v);
        });
      });
      return row ? clone(row) : null;
    },
  }));

  // ── ActivityLog ────────────────────────────────────────────────────────
  jest.spyOn(ActivityLog, 'create').mockImplementation(async (doc) => {
    activityLogs.push({ _id: `act-${activityLogs.length + 1}`, ...doc });
    return doc;
  });

  const reset = () => {
    deposits.length = 0;
    ipnLogs.length = 0;
    activityLogs.length = 0;
    jest.clearAllMocks();
  };

  return {
    deposits,
    ipnLogs,
    activityLogs,
    addDeposit: (doc) => {
      const row = { _id: `dep-${deposits.length + 1}`, history: [], ...doc };
      deposits.push(row);
      return row;
    },
    reset,
  };
};

export default { setupVnpayFakes };
