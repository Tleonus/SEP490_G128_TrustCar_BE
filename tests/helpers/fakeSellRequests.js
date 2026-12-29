import { PHOTO_CATALOG } from '../../src/helpers/customer_cpo/domain/photoCatalog.js';

/** One stored photo for each required item, as a submitted assessment holds them. */
export const requiredPhotos = PHOTO_CATALOG.filter(({ required }) => required).map(({ id: fieldId }) => ({
  id: `file-${fieldId}`, fieldId, phase: 'assessment', publicId: `private/${fieldId}`, format: 'png',
}));
export const requiredPhotoAnswers = Object.fromEntries(requiredPhotos.map(({ id, fieldId }) => [fieldId, [id]]));

/**
 * In-memory stand-in for the native `customer_sell_requests` collection, including its two
 * unique indexes. Only the operators the repository uses are supported.
 */
const read = (record, path) => path.split('.').reduce((value, field) => value?.[field], record);

const matches = (record, filter) => Object.entries(filter).every(([path, expected]) => {
  if (path === '$or') return expected.some(item => matches(record, item));
  const value = read(record, path);
  if (expected?.$in) return expected.$in.includes(value);
  if (expected?.$elemMatch) return (value ?? []).some(item => matches(item, expected.$elemMatch));
  if (expected && typeof expected === 'object') return value >= expected.$gte && (expected.$lt === undefined || value < expected.$lt);
  return value === expected;
});

export function fakeSellRequestCollection() {
  const records = new Map();
  const all = () => [...records.values()];
  const select = filter => all().filter(record => matches(record, filter));

  function insert(record) {
    const duplicate = keyPattern => { throw Object.assign(new Error('Duplicate key'), { code: 11000, keyPattern }); };
    if (all().some(item => item.code === record.code)) duplicate({ code: 1 });
    if (record.open && all().some(item => item.open && item.input.assessmentId === record.input.assessmentId)) {
      duplicate({ 'input.assessmentId': 1 });
    }
    records.set(record._id, record);
  }

  function apply(record, update) {
    Object.assign(record, structuredClone(update.$set ?? {}));
    for (const [field, value] of Object.entries(update.$push ?? {})) (record[field] ??= []).push(structuredClone(value));
    for (const [field, value] of Object.entries(update.$inc ?? {})) record[field] += value;
    for (const [field, value] of Object.entries(update.$max ?? {})) if (!(record[field] >= value)) record[field] = value;
  }

  return {
    rows: () => structuredClone(all()),
    indexes: async () => [],
    findOne: async filter => structuredClone(select(filter)[0] ?? null),
    countDocuments: async filter => select(filter).length,
    find: (filter, { skip = 0, limit, sort }) => ({
      toArray: async () => {
        if (!sort) return structuredClone(select(filter));
        const [[path, direction]] = Object.entries(sort);
        return structuredClone(select(filter)
          .sort((a, b) => (read(a, path) < read(b, path) ? -direction : direction)).slice(skip, skip + limit));
      },
    }),
    updateMany: async (filter, update) => select(filter).forEach(record => apply(record, update)),
    findOneAndUpdate: async (filter, update, { upsert = false } = {}) => {
      const [record] = select(filter);
      if (!record) {
        if (!upsert) return null;
        insert(structuredClone({ ...filter, ...update.$setOnInsert }));
        return structuredClone(records.get(filter._id));
      }
      apply(record, update);
      return structuredClone(record);
    },
  };
}

export const sellRequestRecord = (overrides = {}) => ({
  ownerId: 'customer-1', requestRef: 'ref-1', status: 'SUBMITTED',
  input: { assessmentId: 'assessment-1', contactPhone: '0900000001', desiredPriceVnd: 500000000 },
  receivedAt: '2026-12-27T03:00:00.000Z', updatedAt: '2026-12-27T03:00:00.000Z', receivedBy: 'user-1',
  assessmentSnapshot: {
    templateKey: 'GASOLINE', revision: 1, submittedAt: '2026-12-26T03:00:00.000Z',
    submission: {
      answers: { make: 'Mazda', model: 'CX-5', year: 2021, mileage: 30000, engine: 'good', front: ['photo-1'] },
      evidenceIds: ['photo-1'], assessment: { status: 'PRELIMINARY_ELIGIBLE', score: 1 },
    },
    evidence: [{ id: 'photo-1', fieldId: 'front', phase: 'assessment', publicId: 'private/photo-1', format: 'png' }],
    fields: [
      { id: 'make', label: 'Hãng xe', type: 'TEXT' }, { id: 'front', label: 'Ảnh đầu xe', type: 'IMAGE' },
      { id: 'engine', label: 'Động cơ', type: 'SINGLE_CHOICE', config: { options: [{ id: 'good', label: 'Tốt' }] } },
    ],
    criteria: [{ id: 'ENGINE', label: 'Động cơ' }],
  },
  valuationSnapshot: {
    attemptId: 'attempt-1', range: { minVnd: 400000001, maxVnd: 450000001 }, method: 'COMPARABLE_VEHICLES',
    asOf: 1, policyVersion: 'secret-policy',
  },
  assignee: null, draft: null, quotes: [], visit: null, closedReason: null,
  history: [{ at: '2026-12-27T03:00:00.000Z', action: 'SUBMIT', actorId: 'user-1', actorName: null, actorRole: 'CUSTOMER', from: null, to: 'SUBMITTED', reason: null, detail: null }],
  ...overrides,
});

/** As staff send it; what is stored also has the result. */
export const reviewedChecklist = [
  { id: 'front', label: 'Ảnh đầu xe', score: 8, note: null }, { id: 'ENGINE', label: 'Động cơ', score: 7, note: null },
];

/** A quoted request ready for the customer to answer. */
export const quotedRecord = (overrides = {}) => sellRequestRecord({
  status: 'QUOTED', assignee: { id: 'inspector-1', name: 'Kiểm định Một' },
  quotes: [{
    version: 1, checklist: reviewedChecklist.map(item => ({ ...item, result: 'PASS' })), priceVnd: 430000000, note: 'Xe tốt',
    averageScore: 7.5, scoredCount: 2, needsVisitCount: 0,
    quotedBy: { id: 'inspector-1', name: 'Kiểm định Một' }, quotedAt: '2026-12-27T05:00:00.000Z',
  }],
  ...overrides,
});

export const visitScheduledAt = '2026-12-29T03:00:00.000Z';
export const inspectionTemplate = {
  revision: 3, groups: [{ key: 'ENGINE', label: 'Động cơ', required: true }, { key: 'BRAKE', label: 'Phanh', required: true }],
};
export const finishedInspection = {
  mileage: 42000, priceVnd: 425000000, note: 'Xe đúng mô tả',
  items: [{ id: 'ENGINE', score: 8, note: null }, { id: 'BRAKE', score: 4, note: 'Mòn má phanh' }],
};
const judgedItems = finishedInspection.items.map(item => ({ ...item, result: item.score >= 5 ? 'PASS' : 'FAIL' }));
const inspectionState = {
  templateRevision: 3, arrivedAt: visitScheduledAt, items: inspectionTemplate.groups.map(({ key, label }) => ({ id: key, label, firstResult: null, firstScore: null, firstNote: null })),
  photos: [{ id: 'visit-photo-1', itemId: 'BRAKE', publicId: 'private/visit-photo-1', format: 'jpeg' }],
  draft: { ...finishedInspection, items: judgedItems, conclusion: null },
};

export const scheduledRecord = (overrides = {}) => quotedRecord({
  status: 'VISIT_SCHEDULED', visit: { scheduledAt: visitScheduledAt }, ...overrides,
});
export const inspectingRecord = (overrides = {}) => scheduledRecord({ status: 'INSPECTING', inspection: inspectionState, ...overrides });

/** The assigned inspector offered 425 million; the customer has not answered. */
export const offeredRecord = (overrides = {}) => inspectingRecord({
  status: 'OFFERED', decision: null, purchase: null,
  offers: [{
    ...finishedInspection, version: 1, photoIds: ['visit-photo-1'], offeredAt: '2026-12-29T04:00:00.000Z',
    averageScore: 6,
    items: judgedItems.map((item, index) => ({ ...item, label: inspectionTemplate.groups[index].label })),
    offeredBy: { id: 'inspector-1', name: 'Kiểm định Một' },
  }],
  ...overrides,
});
export const agreedRecord = (overrides = {}) => offeredRecord({
  status: 'SALE_AGREED', decision: { choice: 'SELL', offerVersion: 1, priceVnd: 425000000, at: '2026-12-29T05:00:00.000Z' }, ...overrides,
});
