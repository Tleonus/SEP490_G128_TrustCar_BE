/**
 * @file helpers/purchase_requests/history.js
 * @description One entry of a purchase request's history. `SYSTEM` marks what no person did.
 */

export const SYSTEM = Object.freeze({ id: null, name: null, role: 'SYSTEM' });

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-026 */
export const historyEntry = ({ action, actor = SYSTEM, at, from = null, to = null, reason = null, detail = null }) => ({
  action, at: at.toISOString(), actorId: actor.id ?? null, actorName: actor.name ?? null, actorRole: actor.role,
  from, to, reason, detail,
});
