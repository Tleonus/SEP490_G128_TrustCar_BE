import { publicEstimate } from './valuationResultView.js';

const idPattern = /^[A-Za-z0-9_-]{1,120}$/;
const cursorPattern = /^[A-Za-z0-9_-]{1,240}$/;
const historyFields = ['make', 'model', 'variant', 'year', 'mileage'];
const requestError = (code, statusCode) => Object.assign(new Error(code), { code, statusCode });
const invalidInput = () => requestError('VALIDATION_ERROR', 422);

function requireOwner(actor) {
  if (typeof actor?.id !== 'string' || !actor.id.trim()) throw requestError('UNAUTHENTICATED', 401);
  if (typeof actor.customerId !== 'string' || !actor.customerId.trim()) throw requestError('FORBIDDEN', 403);
  return actor.customerId;
}

function encodeCursor({ submittedAt, id }) {
  return Buffer.from(JSON.stringify([submittedAt, id]), 'utf8').toString('base64url');
}

function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  if (typeof cursor !== 'string' || !cursorPattern.test(cursor)) throw invalidInput();
  let values;
  try {
    values = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidInput();
  }
  if (!Array.isArray(values) || values.length !== 2) throw invalidInput();
  const [submittedAt, id] = values;
  const timestamp = typeof submittedAt === 'string' ? Date.parse(submittedAt) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== submittedAt ||
      typeof id !== 'string' || !idPattern.test(id) || encodeCursor({ submittedAt, id }) !== cursor) {
    throw invalidInput();
  }
  return { submittedAt, id };
}

function publicSummary(record) {
  const answers = record.submission?.answers ?? {};
  const vehicle = Object.fromEntries(historyFields.flatMap(field => (
    typeof answers[field] === 'string' || Number.isSafeInteger(answers[field]) ? [[field, answers[field]]] : []
  )));
  return {
    id: record.id,
    templateKey: record.templateKey,
    submittedAt: record.submittedAt,
    assessmentStatus: record.submission?.assessment?.status ?? null,
    vehicle,
  };
}

/**
 * Read-only history for the authenticated customer. These operations do not
 * depend on the current AI, market or price policy.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-023
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-024
 */
export function createAssessmentHistory({ drafts, attempts, openRequests }) {
  /**
   * Which of these assessments the showroom already holds, so the customer is sent to that request.
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-180
   */
  async function openRequestsOf(ownerId, assessmentIds) {
    const found = await openRequests(ownerId, assessmentIds);
    return new Map(found.flatMap(({ id, code, assessmentIds: used }) => used.map(assessmentId => [assessmentId, { id, code }])));
  }

  return {
    async openRequestOf(actor, assessmentId) {
      return (await openRequestsOf(requireOwner(actor), [assessmentId])).get(assessmentId) ?? null;
    },
    async list(actor, { cursor, limit = 12 } = {}) {
      const ownerId = requireOwner(actor);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30) throw invalidInput();
      const before = decodeCursor(cursor);
      const rows = await drafts.listSubmittedByOwner({ ownerId, before, limit: limit + 1 });
      const page = rows.slice(0, limit).map(publicSummary);
      const sent = await openRequestsOf(ownerId, page.map(({ id }) => id));
      return { items: page.map(item => ({ ...item, openRequest: sent.get(item.id) ?? null })), nextCursor: rows.length > limit ? encodeCursor(page.at(-1)) : null };
    },
    async latestValuation(actor, assessmentId) {
      const ownerId = requireOwner(actor);
      const record = await drafts.findByOwner(assessmentId, ownerId);
      if (!record || record.id !== assessmentId || record.ownerId !== ownerId) {
        throw requestError('ASSESSMENT_NOT_FOUND', 404);
      }
      if (record.status !== 'SUBMITTED') return { status: 'NOT_ESTIMATED' };
      const saved = await attempts.findLatestCompleted({ assessmentId, ownerId });
      return saved?.result ? publicEstimate(saved.result, saved.snapshot?.priceType) : { status: 'NOT_ESTIMATED' };
    },
  };
}
