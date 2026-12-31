import { createHash, randomUUID } from 'node:crypto';

const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const afterWrite = { returnDocument: 'after', includeResultMetadata: false };
const historyReadBudgetMs = 800;
const historyProjection = {
  templateKey: 1, submittedAt: 1, 'submission.assessment.status': 1,
  'submission.answers.make': 1, 'submission.answers.model': 1, 'submission.answers.variant': 1,
  'submission.answers.year': 1, 'submission.answers.mileage': 1,
};

function scopeFilter(id, ownerId) {
  if (!isId(id) || !isId(ownerId)) throw new TypeError('Invalid assessment scope.');
  return { _id: id, ownerId };
}

function attemptFilter({ ownerId, assessmentId, attemptId }) {
  if (![ownerId, assessmentId, attemptId].every(isId)) throw new TypeError('Invalid valuation attempt scope.');
  // Encoding the tuple as JSON keeps delimiters within IDs unambiguous.
  return { _id: JSON.stringify([ownerId, assessmentId, attemptId]), ownerId, assessmentId, id: attemptId };
}

function toAssessment(record) {
  if (!record) return null;
  const { _id, ...fields } = record;
  return { ...fields, id: _id };
}

function toAttempt(record) {
  if (!record) return null;
  const { _id, ...fields } = record;
  return fields;
}

/**
 * Supplies the draft and attempt ports using two native MongoDB collections.
 * No collection/index setup is performed here. The default unique _id index
 * arbitrates concurrent starts, and a guarded update preserves the first result.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-001
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-003
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-023
 */
export function createValuationPersistence({ assessments, valuationAttempts, makeId = randomUUID }) {
  const drafts = {
    async findByOwner(id, ownerId) {
      return toAssessment(await assessments.findOne(scopeFilter(id, ownerId)));
    },
    async listSubmittedByOwner({ ownerId, before, limit }) {
      if (!isId(ownerId) || !Number.isSafeInteger(limit) || limit < 1 || limit > 31) {
        throw new TypeError('Invalid assessment history scope.');
      }
      // Corrected copies are read through the request they belong to.
      const filter = { ownerId, status: 'SUBMITTED', submittedAt: { $type: 'string' }, revisionOf: null };
      if (before) {
        filter.$or = [
          { submittedAt: { $lt: before.submittedAt } },
          { submittedAt: before.submittedAt, _id: { $lt: before.id } },
        ];
      }
      const rows = await assessments.find(filter, {
        projection: historyProjection, sort: { submittedAt: -1, _id: -1 },
        limit, maxTimeMS: historyReadBudgetMs,
      }).toArray();
      return rows.map(toAssessment);
    },
    async create({ ownerId, status, templateKey, revision, answers }) {
      const scope = scopeFilter(makeId(), ownerId);
      if (status !== 'DRAFT' || !isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1) {
        throw new TypeError('Invalid assessment draft.');
      }
      const record = { ...scope, status, templateKey, revision, answers, version: 1 };
      await assessments.insertOne(record);
      return toAssessment(record);
    },
    /**
     * The one editable copy of a sent assessment. Its id follows from the request and the version
     * it copies, so asking twice gives the same copy. An unfinished copy keeps its content unless
     * `restart` is set, and one that was submitted but never reached the request opens again.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-164
     */
    async openRevision({ ownerId, requestId, sourceId, templateKey, revision, answers, evidence }, { restart = false } = {}) {
      if (![requestId, sourceId, templateKey].every(isId)) throw new TypeError('Invalid assessment revision.');
      const filter = scopeFilter(createHash('sha256').update(JSON.stringify([requestId, sourceId])).digest('hex'), ownerId);
      const content = { status: 'DRAFT', answers, evidence };
      const before = await assessments.findOneAndUpdate(
        filter, { $setOnInsert: { ...content, templateKey, revision, revisionOf: requestId, version: 1 } },
        { upsert: true, returnDocument: 'before', includeResultMetadata: false },
      );
      const reopened = before?.status === 'SUBMITTED' ? { status: 'DRAFT', answers: before.submission.answers } : null;
      const changes = restart ? content : reopened;
      if (before && changes) await assessments.updateOne(filter, { $set: changes, $inc: { version: 1 } });
      return { id: filter._id, replaced: before && restart ? before.evidence ?? [] : [] };
    },
    async updateIfCurrent({ id, ownerId, status, templateKey, revision, version }, changes) {
      if (status !== 'DRAFT' || !isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1 ||
          !Number.isSafeInteger(version) || version < 1 || version === Number.MAX_SAFE_INTEGER) return null;
      const filter = { ...scopeFilter(id, ownerId), status, templateKey, revision, version };
      const { answers, submittedAt, submittedBy, submission } = changes;
      const fields = changes.status === 'SUBMITTED'
        ? { status: 'SUBMITTED', submittedAt, submittedBy, submission }
        : { answers };
      return toAssessment(await assessments.findOneAndUpdate(filter, { $set: fields, $inc: { version: 1 } }, afterWrite));
    },
  };

  const attempts = {
    async find(scope) {
      return toAttempt(await valuationAttempts.findOne(attemptFilter(scope)));
    },
    async findLatestCompleted({ assessmentId, ownerId }) {
      if (!isId(assessmentId) || !isId(ownerId)) throw new TypeError('Invalid valuation history scope.');
      const result = await valuationAttempts.findOne({
        assessmentId, ownerId, result: { $ne: null },
      }, {
        projection: { 'snapshot.priceType': 1, result: 1 },
        sort: { 'result.pricing.asOf': -1, _id: -1 },
        maxTimeMS: historyReadBudgetMs,
      });
      return toAttempt(result);
    },
    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-005 */
    async findLatestEstimated({ assessmentId, ownerId, asOf }) {
      if (!isId(assessmentId) || !isId(ownerId) || !Number.isSafeInteger(asOf)) {
        throw new TypeError('Invalid valuation history scope.');
      }
      return toAttempt(await valuationAttempts.findOne({
        assessmentId, ownerId, 'result.pricing.status': 'ESTIMATED', 'result.pricing.asOf': { $lte: asOf },
      }, { sort: { 'result.pricing.asOf': -1, _id: -1 }, maxTimeMS: historyReadBudgetMs }));
    },
    async startIfAbsent(scope, snapshot) {
      const filter = attemptFilter(scope);
      try {
        return toAttempt(await valuationAttempts.findOneAndUpdate(filter, {
          $setOnInsert: { snapshot, result: null },
        }, { ...afterWrite, upsert: true }));
      } catch (error) {
        if (error?.code !== 11000) throw error;
        const winner = await attempts.find(scope);
        if (!winner) throw error;
        return winner;
      }
    },
    async saveResultIfAbsent(scope, result) {
      if (result == null) throw new TypeError('A valuation result is required.');
      const filter = { ...attemptFilter(scope), result: null };
      const updated = await valuationAttempts.findOneAndUpdate(filter, { $set: { result } }, afterWrite);
      return updated ? toAttempt(updated) : attempts.find(scope);
    },
  };

  return { drafts, attempts };
}
