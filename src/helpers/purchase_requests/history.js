/**
 * @file helpers/purchase_requests/history.js
 * @description One entry of a purchase request's history. `SYSTEM` marks what no person did.
 */

import { Roles } from '../../constants/appConstants.js';
import { roleNamesOf } from '../auth/effectivePermissions.js';

export const SYSTEM = Object.freeze({ id: null, name: null, role: 'SYSTEM' });

/** Who acted, from the signed-in account; no account means the system did it. */
export const actorOf = user => {
  if (!user) return SYSTEM;
  const roles = roleNamesOf(user);
  const role = [Roles.MANAGER, Roles.SALES_STAFF].find(name => roles.includes(name)) ?? (user.customer ? Roles.CUSTOMER : 'STAFF');
  return { id: String(user._id), name: user.fullName ?? null, role };
};

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-026 */
export const historyEntry = ({ action, actor = SYSTEM, at, from = null, to = null, reason = null, detail = null }) => ({
  action, at: at.toISOString(), actorId: actor.id ?? null, actorName: actor.name ?? null, actorRole: actor.role,
  from, to, reason, detail,
});
