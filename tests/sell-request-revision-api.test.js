import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createAssessmentHistory } from '../src/helpers/customer_cpo/usecases/assessmentHistory.js';
import { createValuationEvidence } from '../src/helpers/customer_cpo/valuationEvidence.js';
import { createValuationPersistence } from '../src/repositories/customer_cpo/valuationPersistence.js';
import { requiredPhotoAnswers, requiredPhotos } from './helpers/fakeSellRequests.js';
import { CUSTOMER, quoted, review, sellRequestApi, STAFF } from './helpers/sellRequestApi.js';

/** The assessment collection, with only what the draft store uses here. */
function fakeAssessments() {
  const rows = new Map();
  const find = filter => [...rows.values()].find(row => Object.entries(filter).every(([key, value]) => row[key] === value)) ?? null;
  return {
    rows,
    findOne: async filter => structuredClone(find(filter)),
    findOneAndUpdate: async (filter, { $setOnInsert }) => {
      const before = structuredClone(find(filter));
      if (!before) rows.set(filter._id, structuredClone({ ...filter, ...$setOnInsert }));
      return before;
    },
    updateOne: async (filter, { $set = {}, $pull, $inc }) => {
      const row = find(filter);
      if (!row) return { matchedCount: 0 };
      Object.assign(row, structuredClone($set));
      if ($pull) row.evidence = row.evidence.filter(({ id }) => id !== $pull.evidence.id);
      row.version += $inc.version;
      return { matchedCount: 1 };
    },
  };
}

const phone = '0900000001';
let api;
let assessments;
let customer;
let inspector;

/** What the customer's form does: change an answer, then submit the copy. */
const finish = (id, answers = {}) => {
  const row = assessments.rows.get(id);
  Object.assign(row, {
    status: 'SUBMITTED', submittedAt: '2026-12-28T04:00:00.000Z',
    submission: { answers: { ...row.answers, ...answers }, evidenceIds: row.evidence.map(photo => photo.id), assessment: { status: 'NEEDS_INFORMATION' } },
  });
};
const openCopy = (id, body = { version: 1 }) => customer.post(`${CUSTOMER}/${id}/revision`, body);
const sendCopy = (id, assessmentId, change = {}) => customer.put(`${CUSTOMER}/${id}`, {
  version: 1, assessmentId, contactPhone: phone, desiredPriceVnd: 510000000, ...change,
});
const outcome = ({ status, body }) => [status, body.code];

beforeEach(() => {
  assessments = fakeAssessments();
  assessments.rows.set('assessment-1', {
    _id: 'assessment-1', ownerId: 'customer-1', status: 'SUBMITTED', templateKey: 'GASOLINE', revision: 1, version: 3,
    submittedAt: '2026-12-26T03:00:00.000Z', evidence: requiredPhotos,
    submission: {
      answers: { make: 'Mazda', model: 'CX-5', ...requiredPhotoAnswers }, evidenceIds: requiredPhotos.map(({ id }) => id), assessment: { status: 'NEEDS_INFORMATION' },
    },
  });
  const { drafts } = createValuationPersistence({ assessments, valuationAttempts: {} });
  api = sellRequestApi({ drafts, notify: jest.fn() });
  customer = api.as('customer');
  inspector = api.as('inspector');
});

describe('correcting a request nobody has taken', () => {
  test('replaces the content under the same code and sets a new deadline', async () => {
    const { id, code } = await api.submit();
    const before = (await customer.get(`${CUSTOMER}/${id}`)).body.data;
    const copy = (await openCopy(id)).body.data.assessmentId;
    expect((await openCopy(id)).body.data.assessmentId).toBe(copy);
    expect(assessments.rows.get(copy)).toMatchObject({ status: 'DRAFT', revisionOf: id, answers: { make: 'Mazda' } });
    expect(outcome(await sendCopy(id, copy))).toEqual([409, 'ASSESSMENT_NOT_SUBMITTED']);

    api.setClock('2026-12-29T03:00:00.000Z');
    finish(copy, { model: 'CX-8' });
    const sent = await sendCopy(id, copy);
    expect(sent.body.data).toMatchObject({ id, code, status: 'SUBMITTED', version: 2, desiredPriceVnd: 510000000, vehicle: { model: 'CX-8' }, assessmentId: copy });
    expect(sent.body.data.reviewDueAt > before.reviewDueAt).toBe(true);
    expect(sent.body.data.milestones.map(({ action }) => action)).toEqual(['SUBMIT', 'EDIT']);
    // The answer was lost and the browser tries again; so does the very first submission.
    expect((await sendCopy(id, copy)).body.data.version).toBe(2);
    expect((await api.submit()).id).toBe(id);
    expect((await inspector.get(`${STAFF}/${id}`)).body.data.assessment.answers).toContainEqual({ id: 'model', label: 'model', value: 'CX-8' });
  });

  test('the first assessment still belongs to the corrected request until it is closed', async () => {
    const row = assessments.rows.get('assessment-1');
    const drafts = { listSubmittedByOwner: async () => [{ ...row, id: 'assessment-1' }, { ...row, id: 'assessment-other' }] };
    const history = createAssessmentHistory({ drafts, attempts: {}, openRequests: api.repository.findOpenByAssessments });
    const actor = { id: 'user-1', customerId: 'customer-1' };
    const linked = async () => (await history.list(actor)).items.map(({ openRequest }) => openRequest);
    expect(await linked()).toEqual([null, null]);

    const { id, code } = await api.submit();
    expect(await linked()).toEqual([{ id, code }, null]);
    const copy = (await openCopy(id)).body.data.assessmentId;
    finish(copy, { model: 'CX-8' });
    await sendCopy(id, copy);
    expect(await linked()).toEqual([{ id, code }, null]);
    expect(await history.openRequestOf(actor, copy)).toEqual({ id, code });
    expect(await history.openRequestOf({ id: 'user-2', customerId: 'customer-2' }, copy)).toBeNull();

    const again = () => customer.post(CUSTOMER, { assessmentId: 'assessment-1', requestRef: 'ref-2', contactPhone: phone, desiredPriceVnd: 500000000 });
    expect(outcome(await again())).toEqual([409, 'SELL_REQUEST_ALREADY_OPEN']);
    await customer.post(`${CUSTOMER}/${id}/withdraw`, { version: 2 });
    expect(await linked()).toEqual([null, null]);
    expect((await again()).status).toBe(201);
  });

  test('loses to the showroom taking the request, which stays as it was sent', async () => {
    const { id } = await api.submit();
    const copy = (await openCopy(id)).body.data.assessmentId;
    finish(copy, { model: 'CX-8' });
    await inspector.post(`${STAFF}/${id}/claim`, { version: 1 });
    expect(outcome(await sendCopy(id, copy))).toEqual([409, 'SELL_REQUEST_ALREADY_CLAIMED']);
    expect(outcome(await openCopy(id, { version: 2 }))).toEqual([409, 'SELL_REQUEST_ALREADY_CLAIMED']);
    expect((await customer.get(`${CUSTOMER}/${id}`)).body.data).toMatchObject({ vehicle: { model: 'CX-5' }, desiredPriceVnd: 500000000 });
  });

  test('of a correction and a claim at the same moment, exactly one wins', async () => {
    const { id } = await api.submit();
    const copy = (await openCopy(id)).body.data.assessmentId;
    finish(copy);
    const results = await Promise.all([sendCopy(id, copy), inspector.post(`${STAFF}/${id}/claim`, { version: 1 })]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(api.requests.rows()[0].version).toBe(2);
  });

  test('a photo taken off the copy keeps its file, a new one does not, and starting over restores the copy', async () => {
    const { id } = await api.submit();
    const copy = (await openCopy(id)).body.data.assessmentId;
    const media = { remove: jest.fn(async () => {}) };
    const { drafts } = createValuationPersistence({ assessments, valuationAttempts: {} });
    const evidence = createValuationEvidence({ assessments, drafts, media });
    assessments.rows.get(copy).evidence.push({ id: 'new-photo', fieldId: 'photo_front', phase: 'assessment', publicId: 'p/new', format: 'png' });
    await evidence.remove({ assessmentId: copy, ownerId: 'customer-1', evidenceId: requiredPhotos[0].id });
    expect(media.remove).not.toHaveBeenCalled();
    await evidence.remove({ assessmentId: copy, ownerId: 'customer-1', evidenceId: 'new-photo' });
    expect(media.remove).toHaveBeenCalledTimes(1);

    api.files.set('left-over', 'bytes');
    assessments.rows.get(copy).evidence.push({ id: 'left-over', fieldId: 'photo_front', phase: 'assessment', publicId: 'p/x', format: 'png' });
    await openCopy(id, { version: 1, restart: true });
    expect(assessments.rows.get(copy).evidence.map(photo => photo.id)).toEqual(requiredPhotos.map(photo => photo.id));
    expect(api.files.has('left-over')).toBe(false);
    expect(api.requests.rows()[0].assessmentSnapshot.evidence).toHaveLength(requiredPhotos.length);
  });

  test('a copy that never reached the request opens again with what was typed', async () => {
    const { id } = await api.submit();
    const copy = (await openCopy(id)).body.data.assessmentId;
    finish(copy, { model: 'CX-8' });
    await openCopy(id);
    expect(assessments.rows.get(copy)).toMatchObject({ status: 'DRAFT', answers: { model: 'CX-8' } });
  });

  test('a copy cannot become another request, and no other form can replace this one', async () => {
    const { id } = await api.submit();
    const copy = (await openCopy(id)).body.data.assessmentId;
    finish(copy);
    const asNew = await customer.post(CUSTOMER, { assessmentId: copy, requestRef: 'ref-2', contactPhone: phone, desiredPriceVnd: 510000000 });
    expect(outcome(asNew)).toEqual([409, 'SELL_REQUEST_REFERENCE_CONFLICT']);
    expect(outcome(await sendCopy(id, 'assessment-1'))).toEqual([404, 'ASSESSMENT_NOT_FOUND']);
    expect((await sendCopy(id, copy, { desiredPriceVnd: 1 })).body.errors).toEqual(['desiredPriceVnd']);
    expect((await api.as('otherCustomer').post(`${CUSTOMER}/${id}/revision`, { version: 1 })).status).toBe(404);
  });
});

describe('asking for another first appraisal', () => {
  const reason = 'Xe tôi vừa bảo dưỡng lớn ở hãng';

  test('twice, with the earlier results kept, then no more', async () => {
    const id = await quoted(api);
    const ask = (version, quoteVersion, change = {}) => customer.post(`${CUSTOMER}/${id}/reappraisal`, { version, quoteVersion, reason, ...change });
    const first = await ask(3, 1, { desiredPriceVnd: 480000000 });
    expect(first.body.data).toMatchObject({
      status: 'IN_REVIEW', desiredPriceVnd: 480000000, quote: { version: 1, priceVnd: 430000000 }, reappraisal: { used: 1, max: 2, requests: [{ number: 1, reason }] },
    });
    expect(first.body.data.reappraisal.requests[0]).not.toHaveProperty('previousPriceVnd');
    const visit = { version: 4, quoteVersion: 1, visitAt: '2026-12-29T03:00:00.000Z' };
    expect(outcome(await customer.post(`${CUSTOMER}/${id}/accept`, visit))).toEqual([409, 'SELL_REQUEST_STATE_CONFLICT']);

    const staff = (await inspector.get(`${STAFF}/${id}`)).body.data;
    expect(staff).toMatchObject({
      assignee: { name: 'Kiểm định Một' }, draft: { priceVnd: 430000000, checklist: expect.arrayContaining([expect.objectContaining({ score: 8 })]) },
      reappraisal: { requests: [{ reason, desiredPriceVnd: 480000000, previousPriceVnd: 500000000 }] },
    });
    await inspector.post(`${STAFF}/${id}/quote`, { ...review(4), priceVnd: 450000000 });
    expect(outcome(await ask(5, 1))).toEqual([409, 'QUOTE_VERSION_CHANGED']);
    expect((await ask(5, 2)).status).toBe(200);
    // Staff changing their own result does not use up a turn.
    await inspector.post(`${STAFF}/${id}/quote`, review(6));
    const last = await inspector.post(`${STAFF}/${id}/quote`, review(7));
    expect(last.body.data.quotes).toHaveLength(4);
    expect(outcome(await ask(8, 4))).toEqual([409, 'REAPPRAISAL_LIMIT_REACHED']);
    expect((await customer.post(`${CUSTOMER}/${id}/accept`, { version: 8, quoteVersion: 4, visitAt: visit.visitAt })).status).toBe(200);
  });
});

test('the customer is told, can mark it read, and staff can still work on the version they opened', async () => {
  const id = await quoted(api);
  const list = async user => (await api.as(user).get(`${CUSTOMER}/notifications`)).body.data;
  const seen = await list('customer');
  expect(seen).toMatchObject({ unreadCount: 2 });
  expect(seen.items.map(({ event }) => event).sort()).toEqual(['CLAIM', 'QUOTE']);
  expect(JSON.stringify(seen)).not.toMatch(/Kiểm định|430000000/);
  expect(await list('otherCustomer')).toEqual({ items: [], unreadCount: 0 });

  const read = await customer.post(`${CUSTOMER}/notifications/read`, { until: seen.items[0].at });
  expect(read.body.data.unreadCount).toBe(0);
  expect((await inspector.post(`${STAFF}/${id}/quote`, review(3))).status).toBe(200);
  expect((await customer.post(`${CUSTOMER}/notifications/read`, {})).status).toBe(422);
  expect((await inspector.get(`${CUSTOMER}/notifications`)).status).toBe(403);
});
