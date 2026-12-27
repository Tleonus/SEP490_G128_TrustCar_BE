/**
 * @file migrations/sellRequestIndexes.js
 * @description Collection and index definitions of sell requests. The server only checks that
 * the unique indexes exist; creating them is the job of scripts/setup-sell-requests.js.
 */

export const SELL_REQUEST_COLLECTION = 'customer_sell_requests';

export const SELL_REQUEST_INDEXES = Object.freeze([
  {
    key: { 'input.assessmentId': 1 },
    options: { name: 'uniq_open_assessment', unique: true, partialFilterExpression: { open: true } },
  },
  { key: { code: 1 }, options: { name: 'uniq_code', unique: true } },
  { key: { ownerId: 1, receivedAt: -1 }, options: { name: 'owner_received' } },
  { key: { status: 1, receivedAt: -1 }, options: { name: 'status_received' } },
  { key: { 'assignee.id': 1, receivedAt: -1 }, options: { name: 'assignee_received' } },
  { key: { 'visit.scheduledAt': 1, status: 1 }, options: { name: 'visit_status' } },
]);

/** An index with the right name but another shape does not count: it would not protect the data. */
export const matchesDefinition = (existing, { key, options }) => (
  existing?.name === options.name &&
  JSON.stringify(existing.key) === JSON.stringify(key) &&
  Boolean(existing.unique) === Boolean(options.unique) &&
  JSON.stringify(existing.partialFilterExpression ?? null) === JSON.stringify(options.partialFilterExpression ?? null)
);

export const missingIndexes = existing => SELL_REQUEST_INDEXES.filter(definition => (
  !existing.some(index => matchesDefinition(index, definition))
));
