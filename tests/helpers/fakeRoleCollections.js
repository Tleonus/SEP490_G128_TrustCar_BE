/**
 * @file fakeRoleCollections.js
 * @description In-memory `roles` / `users` collections for the role migration tests. They record
 * every write, match arrays exactly for `$eq` as MongoDB does, and can fail after N writes to
 * imitate an interrupted run.
 */

import mongoose from 'mongoose';
import { clone, norm } from './fakeAppointmentQuery.js';

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId);
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const fits = (value, cond) => {
  if (!isPlainObject(cond)) return same(value, cond);
  return '$exists' in cond ? (value !== undefined) === cond.$exists : same(value, cond.$eq);
};
const matches = (doc, filter) => Object.entries(filter).every(([key, cond]) => fits(doc[key], cond));

export const fakeCollection = (docs, state) => {
  const write = ({ filter, update }) => {
    if (Object.keys(filter).length === 0) throw new Error('empty filter');
    if (state.failAfter !== null && state.writes >= state.failAfter) throw new Error('connection lost');
    const doc = docs.find((item) => matches(item, filter));
    if (!doc) return 0;
    state.writes += 1;
    Object.assign(doc, clone(update.$set));
    Object.entries(update.$inc ?? {}).forEach(([key, by]) => { doc[key] = (doc[key] ?? 0) + by; });
    return 1;
  };
  return {
    docs,
    find: (_filter, { projection }) => ({
      toArray: async () => docs.map((doc) =>
        clone(Object.fromEntries(Object.entries(doc).filter(([key]) => projection[key])))),
    }),
    updateOne: async (filter, update) => ({ modifiedCount: write({ filter, update }) }),
    bulkWrite: async (operations) => {
      let modifiedCount = 0;
      operations.forEach(({ updateOne }) => { modifiedCount += write(updateOne); });
      return { modifiedCount };
    },
  };
};

const id = () => new mongoose.Types.ObjectId();

/** Roles and accounts as the previous version stores them. */
export const legacyData = () => {
  const roles = ['ADMIN', 'SALES_STAFF', 'INSPECTOR', 'CUSTOMER'].map((name) => ({ _id: id(), name, permissions: ['x'], isActive: true }));
  const idOf = Object.fromEntries(roles.map((role) => [role.name, role._id]));
  const user = (email, names, extra = {}) => ({
    _id: id(), email, phone: '0901234567', password: `hash-${email}`, role: idOf[names[0]], roleName: names[0],
    roles: names.map((name) => idOf[name]), roleNames: names, isActive: true, lockedUntil: null, tokenVersion: 3, ...extra,
  });
  const old = user('old@trustcar.vn', ['ADMIN']);
  delete old.roleNames; // from before KAN-93
  delete old.roles;
  delete old.tokenVersion;
  return {
    roles,
    users: [
      user('admin@trustcar.vn', ['ADMIN']),
      user('multi@trustcar.vn', ['SALES_STAFF', 'INSPECTOR', 'ADMIN']),
      user('inspector@trustcar.vn', ['INSPECTOR']),
      user('locked@trustcar.vn', ['ADMIN'], { lockedUntil: new Date('2099-12-31'), isActive: false }),
      old,
      user('sales@trustcar.vn', ['SALES_STAFF']),
      user('khach@trustcar.vn', ['CUSTOMER']),
    ],
  };
};
