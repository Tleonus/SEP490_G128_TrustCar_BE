import express from 'express';
import request from 'supertest';
import { describe, expect, jest, test } from '@jest/globals';
import { createCustomerValuationRouter, createValuationUploadMiddleware } from '../src/app/customer_valuations/router.js';
import { createCustomerValuationApplication } from '../src/app/customer_valuations/service.js';
import { PreliminaryAssessmentResult } from '../src/helpers/customer_cpo/domain/assessmentScore.js';
import { InspectionResult } from '../src/helpers/inspections/domain/criteria.js';
import { PHOTO_CATALOG } from '../src/helpers/customer_cpo/domain/photoCatalog.js';
import { ValuationPriceKind } from '../src/helpers/customer_cpo/domain/valuationPricing.js';
import { CONDITION_FACTOR } from '../src/helpers/customer_cpo/domain/conditionPricing.js';
import { publicEstimate } from '../src/helpers/customer_cpo/usecases/valuationResultView.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const assessmentId = 'assessment-1';
/** All a customer may learn about an estimate; the price itself is read from the saved attempt. */
const estimated = { status: 'ESTIMATED', asOf: Date.parse('2026-11-30T08:00:00Z') };

function makeApp(application, { customer = actor.customerId, upload } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/customer/vehicle-assessments', createCustomerValuationRouter({
    auth: [(req, _res, next) => {
      req.userId = actor.id;
      req.user = customer ? { customer } : {};
      next();
    }],
    getApplication: () => application,
    upload: upload ?? ((_req, _res, next) => next()),
  }));
  return app;
}

function memoryCollection() {
  const records = new Map();
  const fieldOf = (record, path) => path.split('.').reduce((value, field) => value?.[field], record);
  const matches = (record, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(clause => matches(record, clause));
    const field = fieldOf(record, key);
    if (value && typeof value === 'object') {
      if (Object.hasOwn(value, '$lt')) return field < value.$lt;
      if (Object.hasOwn(value, '$ne')) return field !== value.$ne && field !== undefined;
      if (Object.hasOwn(value, '$type')) return typeof field === value.$type;
    }
    return value === null ? field == null : field === value;
  });
  const matching = filter => {
    const record = records.get(filter._id);
    return record && matches(record, filter) ? record : null;
  };
  const query = (filter, { sort = {}, limit } = {}) => {
    const rows = [...records.values()].filter(record => matches(record, filter));
    rows.sort((left, right) => {
      for (const [key, direction] of Object.entries(sort)) {
        const a = fieldOf(left, key);
        const b = fieldOf(right, key);
        if (a !== b) return (a < b ? -1 : 1) * direction;
      }
      return 0;
    });
    return rows.slice(0, limit);
  };
  return {
    findOne: async (filter, options) => structuredClone(query(filter, options)[0] ?? null),
    find: (filter, options) => ({ toArray: async () => structuredClone(query(filter, options)) }),
    insertOne: async record => records.set(record._id, structuredClone(record)),
    updateOne: async (filter, update) => {
      const record = matching(filter);
      if (!record) return { matchedCount: 0 };
      record.evidence = [...(record.evidence ?? []), structuredClone(update.$push.evidence)];
      record.version += update.$inc.version;
      return { matchedCount: 1 };
    },
    findOneAndUpdate: async (filter, update, options = {}) => {
      let record = matching(filter);
      if (!record && options.upsert) {
        if (records.has(filter._id)) throw Object.assign(new Error('Duplicate fixture key'), { code: 11000 });
        record = { ...filter, ...structuredClone(update.$setOnInsert ?? {}) };
        records.set(filter._id, record);
      }
      if (!record) return null;
      Object.assign(record, structuredClone(update.$set ?? {}));
      if (update.$inc?.version) record.version += update.$inc.version;
      return structuredClone(record);
    },
  };
}

function applicationFixture({
  market, marketPrices, conditionPricing = { maxDiscountBps: 1000, rules: { ENGINE: { failDiscountBps: 800 } } },
  evidence = false, secondCriterion = false, variant, includeInternal = true, minimumInternalSamples = 1,
  purchaseQuote, inventoryPrices = [400_000_000, 410_000_000, 420_000_000],
  makeId = () => assessmentId, sentWithRatings = false,
  analysis = { explain: jest.fn(async () => ({ factors: [ValuationPriceKind.SHOWROOM_LISTING, CONDITION_FACTOR] })) },
} = {}) {
  const answers = {
    make: 'TrustCar', model: 'Model One', year: 2022, mileage: 30000, condition: 'pass',
  };
  const fields = [
    { id: 'make', label: 'Hãng xe', type: 'TEXT', required: true, config: { maxLength: 60 } },
    { id: 'model', label: 'Dòng xe', type: 'TEXT', required: true, config: { maxLength: 100 } },
    { id: 'year', label: 'Năm sản xuất', type: 'NUMBER', required: true, config: { min: 1900, max: 2030, integer: true } },
    { id: 'mileage', label: 'Số km đã đi', type: 'NUMBER', required: true, config: { min: 0, max: 2000000, integer: true } },
    { id: 'condition', label: 'Tình trạng động cơ', type: 'SINGLE_CHOICE', required: true,
      config: { options: [{ id: 'pass', label: 'Tốt', result: InspectionResult.PASS }, { id: 'fail', label: 'Không tốt', result: InspectionResult.FAIL }] } },
  ];
  const valuationFields = fields.slice(0, 4).map(field => ({ ...field, reuseFrom: field.id }));
  if (variant) {
    const field = { id: 'variant', label: 'Phiên bản', type: 'TEXT', required: false, config: { maxLength: 100 } };
    answers.variant = variant;
    fields.push(field);
    valuationFields.push({ ...field, reuseFrom: field.id });
  }
  const criteria = {
    ENGINE: { verification: evidence ? 'EVIDENCE' : 'DECLARATION', required: !evidence, excludesOnFail: false,
      maxPoints: 1, answerField: 'condition', ...(evidence ? { evidenceField: 'photo_damage' } : {}) },
  };
  const groups = [{ key: 'ENGINE', label: 'Động cơ', required: !evidence }];
  if (secondCriterion) {
    fields.push({ ...fields[4], id: 'bodyCondition', label: 'Tình trạng thân vỏ' });
    criteria.BODY = { verification: 'DECLARATION', required: true, excludesOnFail: false,
      maxPoints: 1, answerField: 'bodyCondition' };
    groups.push({ key: 'BODY', label: 'Thân vỏ', required: true });
  }
  const policyConfig = {
    pricingVersion: 'price-v1',
    pricing: { minimumSamples: 3, minimumInternalSamples, listingMaxAgeDays: 90, saleMaxAgeDays: 180,
      yearRadius: 1, mileageToleranceKm: 30000, lowerPercentile: 0.25, upperPercentile: 0.75,
      queryLimit: 100, maxTimeMs: 800 },
    ...(market ? { market } : {}),
    ...(purchaseQuote !== undefined ? { purchaseQuote } : {}),
    policies: [{
      templateKey: 'GASOLINE', revision: 4, version: 'showroom-policy-v4', minimumScore: 0,
      minimumCompleteness: evidence ? 0.5 : 1, allowedAssessmentStatuses: [PreliminaryAssessmentResult.ELIGIBLE, PreliminaryAssessmentResult.NEEDS_INFORMATION],
      fields, valuationFields, criteria, ...(conditionPricing ? { conditionPricing } : {}),
    }],
  };
  const revisions = {
    findCurrent: async () => ({ templateKey: 'GASOLINE', revision: 4, groups }),
    findRevision: async () => ({ templateKey: 'GASOLINE', revision: 4, groups }),
  };
  const asOf = Date.parse('2026-11-30T08:00:00Z');
  const vehicleRows = inventoryPrices.map((price, index) => ({ ...answers, variant: undefined, _id: `car-${index}`,
    price, listedDate: new Date(asOf - 1000) }));
  const cursor = { sort: () => cursor, limit: () => cursor, maxTimeMS: () => cursor, lean: async () => includeInternal ? vehicleRows : [] };
  const cars = { collection: { name: 'cars' }, find: () => cursor };
  const aggregate = { option: () => aggregate, exec: async () => [] };
  const sales = { aggregate: () => aggregate };
  const assessments = memoryCollection();
  const valuationAttempts = memoryCollection();
  const application = createCustomerValuationApplication({
    assessments, valuationAttempts, revisions, cars, sales,
    media: { put: async () => ({}), read: async () => ({}), remove: async () => {} },
    policyConfig, marketPrices, analysis,
    now: () => asOf, makeId,
  });
  return {
    application: { ...application, submit: async (caller, command) => {
      await attachRequiredPhotos(assessments, command.draftId);
      const { answers: rated } = await assessments.findOne({ _id: command.draftId });
      const result = await application.submit(caller, command);
      if (sentWithRatings) await restoreRatings(assessments, command.draftId, rated);
      return result;
    } }, answers, analysis, assessments, valuationAttempts,
    stored: async id => {
      const { result, snapshot } = await valuationAttempts.findOne({ id });
      return publicEstimate(result, snapshot.priceType);
    },
  };
}

/** A form submitted while the customer still chose ratings: its price must keep counting them. */
async function restoreRatings(assessments, id, { condition, bodyCondition }) {
  const { submission } = await assessments.findOne({ _id: id });
  const ratings = { condition, ...(bodyCondition ? { bodyCondition } : {}) };
  await assessments.findOneAndUpdate({ _id: id }, { $set: {
    submission: { ...submission, answers: { ...submission.answers, ...ratings } },
  } });
}

/** These tests are about pricing; the photo rules have their own file. */
async function attachRequiredPhotos(assessments, id) {
  const { version, answers, evidence = [] } = await assessments.findOne({ _id: id });
  const photos = PHOTO_CATALOG.filter(({ required }) => required)
    .map(({ id: fieldId }) => ({ id: `file-${fieldId}`, fieldId, phase: 'assessment' }));
  await assessments.findOneAndUpdate({ _id: id, version }, { $set: {
    evidence: [...evidence, ...photos],
    answers: { ...answers, ...Object.fromEntries(photos.map(photo => [photo.fieldId, [photo.id]])) },
  } });
}

const purchaseQuoteConfig = {
  enabled: true, version: 'quote-v1', outsideCostsVnd: 12_000_000, riskReserveVnd: 8_000_000,
  targetProfitVnd: 20_000_000, negotiationReserveVnd: 5_000_000, rangeWidthVnd: 10_000_000,
};

async function submittedPricingPath(application, answers) {
  const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers });
  await application.submit(actor, { draftId: draft.id, revision: 4 });
  return `/api/v1/customer/vehicle-assessments/${draft.id}`;
}

function parseBuffer(response, callback) {
  const chunks = [];
  response.on('data', chunk => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Customer vehicle assessment API', () => {
  test('lists only the current account’s submitted vehicles in stable pages', async () => {
    let sequence = 0;
    const { application, answers } = applicationFixture({ makeId: () => `assessment-${++sequence}` });
    const root = '/api/v1/customer/vehicle-assessments';
    await submittedPricingPath(application, answers);
    await submittedPricingPath(application, { ...answers, model: 'Model Two' });
    await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers });
    const other = { id: 'user-other', customerId: 'other' };
    const otherDraft = await application.save(other, { templateKey: 'GASOLINE', revision: 4, answers });
    await application.submit(other, { draftId: otherDraft.id, revision: 4 });

    const client = request(makeApp(application));
    const first = await client.get(root).query({ limit: 1 });
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    expect(first.body.data).toEqual({
      items: [{
        id: 'assessment-2', templateKey: 'GASOLINE', submittedAt: '2026-11-30T08:00:00.000Z',
        assessmentStatus: PreliminaryAssessmentResult.NEEDS_INFORMATION,
        vehicle: { make: answers.make, model: 'Model Two', year: answers.year, mileage: answers.mileage },
        openRequest: null,
      }],
      nextCursor: expect.any(String),
    });
    const second = await client.get(root).query({ limit: 1, cursor: first.body.data.nextCursor });
    expect(second.status).toBe(200);
    expect(second.body.data.items.map(item => item.id)).toEqual(['assessment-1']);
    expect(second.body.data.nextCursor).toBeNull();
    expect((await client.get(root).query({ cursor: 'invalid' })).status).toBe(422);
    expect((await client.get(root).query({ ownerId: 'other' })).status).toBe(422);

    const otherClient = request(makeApp(application, { customer: 'other' }));
    const otherList = await otherClient.get(root);
    expect(otherList.body.data.items.map(item => item.id)).toEqual([otherDraft.id]);
    expect((await otherClient.get(`${root}/assessment-1`)).status).toBe(404);
    expect((await otherClient.get(`${root}/assessment-1/valuations/latest`)).status).toBe(404);
  });

  test('reopens the most recent saved public estimate in a new session after creating another vehicle', async () => {
    let sequence = 0;
    const { application, answers, analysis, valuationAttempts } = applicationFixture({
      makeId: () => `assessment-${++sequence}`, purchaseQuote: purchaseQuoteConfig,
      inventoryPrices: [780_000_000, 800_000_000, 820_000_000],
    });
    const first = await submittedPricingPath(application, answers);
    const client = request(makeApp(application));
    const quote = await client.post(`${first}/valuations`).send({
      attemptId: 'purchase', answers: {}, priceType: 'PURCHASE_REFERENCE',
    });
    expect(quote.body.data.status).toBe('ESTIMATED');
    const original = await client.get(first);
    const second = await submittedPricingPath(application, { ...answers, model: 'Model Two' });
    const scope = { assessmentId: 'assessment-1', ownerId: actor.customerId };
    const saved = await valuationAttempts.findOne({ ...scope, id: 'purchase' });
    await valuationAttempts.insertOne({ ...scope, _id: 'in-progress', result: null });
    await valuationAttempts.insertOne({
      ...scope, _id: 'older',
      result: { ...saved.result, pricing: { ...saved.result.pricing, asOf: Date.parse('2026-11-29T08:00:00.000Z') } },
    });

    const nextSession = request(makeApp(application));
    const reopened = await nextSession.get(first);
    const price = await nextSession.get(`${first}/valuations/latest`);
    const empty = await nextSession.get(`${second}/valuations/latest`);
    expect(reopened.body.data).toEqual(original.body.data);
    expect(price.status).toBe(200);
    expect(price.body.data).toEqual(quote.body.data);
    expect(empty.body.data).toEqual({ status: 'NOT_ESTIMATED' });
    expect(analysis.explain).toHaveBeenCalledTimes(1);
  });

  test('returns and reopens the capped purchase estimate when the configured AI has no response', async () => {
    const explain = jest.fn(async () => null);
    const { application, answers, stored } = applicationFixture({
      analysis: { explain }, purchaseQuote: purchaseQuoteConfig,
      inventoryPrices: [780_000_000, 800_000_000, 820_000_000],
    });
    const path = await submittedPricingPath(application, answers);
    const client = request(makeApp(application));
    const command = { attemptId: 'purchase-fallback', answers: {}, priceType: 'PURCHASE_REFERENCE' };
    const quote = await client.post(`${path}/valuations`).send(command);
    expect(quote.status).toBe(200);
    expect(quote.body.data).toEqual(estimated);
    const saved = await stored('purchase-fallback');
    expect(saved).toMatchObject({
      status: 'ESTIMATED', priceType: 'PURCHASE_REFERENCE', analysisMode: 'SOURCE_BASED',
      range: { minVnd: 735_000_000, maxVnd: 745_000_000 },
      explanation: [
        'So sánh với giá niêm yết của xe tương đương tại showroom.',
        'Các tiêu chí đã đánh giá không tạo khoản giảm theo chính sách showroom. Chưa có đủ căn cứ cho: Động cơ.',
      ],
    });
    for (const field of ['ceilingVnd', 'breakdown', 'targetProfitVnd', 'riskReserveVnd', 'outsideCostsVnd', 'negotiationReserveVnd']) {
      expect(saved).not.toHaveProperty(field);
    }
    const replay = await client.post(`${path}/valuations`).send(command);
    const history = await client.get(`${path}/valuations/latest`);
    expect(replay.body.data).toEqual(quote.body.data);
    expect(history.body.data).toEqual(quote.body.data);
    expect(explain).toHaveBeenCalledTimes(1);
  });

  test('returns only the public purchase quote and preserves a legacy sale attempt', async () => {
    const { application, answers, analysis, stored } = applicationFixture({
      purchaseQuote: purchaseQuoteConfig, inventoryPrices: [780_000_000, 800_000_000, 820_000_000],
    });
    const path = await submittedPricingPath(application, answers);
    const client = request(makeApp(application));
    const form = await client.get(`${path}/valuation-form`);
    expect(form.body.data.priceType).toBe('PURCHASE_REFERENCE');
    expect(form.body.data).not.toHaveProperty('targetProfitVnd');

    const legacyBody = { attemptId: 'legacy', answers: {} };
    const legacy = await client.post(`${path}/valuations`).send(legacyBody);
    expect(legacy.body.data).toEqual(estimated);
    const savedLegacy = await stored('legacy');
    expect(savedLegacy).toMatchObject({ status: 'ESTIMATED', label: 'Giá bán tham khảo',
      range: { minVnd: 790_000_000, maxVnd: 810_000_000 } });
    expect(savedLegacy).not.toHaveProperty('priceType');

    const wrongMode = await client.post(`${path}/valuations`).send({ ...legacyBody, priceType: 'PURCHASE_REFERENCE' });
    expect(wrongMode.body.data).toEqual({ status: 'BLOCKED', reason: 'VALUATION_ATTEMPT_RESTART_REQUIRED' });

    const command = { attemptId: 'purchase', answers: {}, priceType: 'PURCHASE_REFERENCE' };
    const quote = await client.post(`${path}/valuations`).send(command);
    expect(quote.status).toBe(200);
    expect(quote.body.data).toEqual(estimated);
    const savedPurchase = await stored('purchase');
    expect(savedPurchase).toMatchObject({ status: 'ESTIMATED', priceType: 'PURCHASE_REFERENCE',
      label: 'Giá thu mua tham khảo từ TrustCar', range: { minVnd: 735_000_000, maxVnd: 745_000_000 } });
    for (const field of ['ceilingVnd', 'breakdown', 'targetProfitVnd', 'riskReserveVnd', 'outsideCostsVnd', 'negotiationReserveVnd']) {
      expect(JSON.stringify(savedPurchase)).not.toContain(field);
    }
    expect(analysis.explain).toHaveBeenLastCalledWith(expect.objectContaining({ range: savedPurchase.range }));
    expect(analysis.explain.mock.lastCall[0]).not.toHaveProperty('targetProfitVnd');

    const replay = await client.post(`${path}/valuations`).send(command);
    expect(replay.body.data).toEqual(quote.body.data);
    expect(analysis.explain).toHaveBeenCalledTimes(2);
    const legacyReplay = await client.post(`${path}/valuations`).send(legacyBody);
    expect(legacyReplay.body.data).toEqual(legacy.body.data);

    const otherOwner = await request(makeApp(application, { customer: 'other' })).post(`${path}/valuations`).send(command);
    expect(otherOwner.status).toBe(404);
  });

  test('an enabled purchase quote with missing costs returns no range or market substitute', async () => {
    const { application, answers, analysis } = applicationFixture({
      purchaseQuote: { ...purchaseQuoteConfig, outsideCostsVnd: undefined },
    });
    const path = await submittedPricingPath(application, answers);
    const client = request(makeApp(application));
    const form = await client.get(`${path}/valuation-form`);
    expect(form.body.data.priceType).toBe('PURCHASE_REFERENCE');
    const command = { attemptId: 'purchase', answers: {}, priceType: 'PURCHASE_REFERENCE' };
    const tampered = await client.post(`${path}/valuations`).send({ ...command, outsideCostsVnd: 0 });
    expect(tampered.status).toBe(422);
    const quote = await client.post(`${path}/valuations`).send(command);
    expect(quote.body.data).toEqual({ status: 'UNAVAILABLE', reason: 'PURCHASE_QUOTE_UNAVAILABLE' });
    expect(analysis.explain).not.toHaveBeenCalled();
  });

  test('returns configured template in the authenticated success envelope', async () => {
    const application = { getTemplate: jest.fn(async (_actor, key) => ({ templateKey: key, revision: 4, fields: [] })) };
    const response = await request(makeApp(application)).get('/api/v1/customer/vehicle-assessments/templates/GASOLINE');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toEqual({ success: true, message: 'OK', data: { templateKey: 'GASOLINE', revision: 4, fields: [] } });
    expect(application.getTemplate).toHaveBeenCalledWith(actor, 'GASOLINE');
  });

  test('rejects invalid JSON before dispatching to the application', async () => {
    const application = { save: jest.fn() };
    const response = await request(makeApp(application)).post('/api/v1/customer/vehicle-assessments')
      .send({ templateKey: 'INVALID', revision: 0, answers: {} });

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(application.save).not.toHaveBeenCalled();
  });

  test('creates and edits drafts using the authenticated customer as owner', async () => {
    const application = { save: jest.fn(async (_actor, command) => ({ id: assessmentId, ...command })) };
    const app = makeApp(application);
    const created = await request(app).post('/api/v1/customer/vehicle-assessments')
      .send({ templateKey: 'GASOLINE', revision: 4, answers: { make: 'VinFast' } });
    const updated = await request(app).patch(`/api/v1/customer/vehicle-assessments/${assessmentId}`)
      .send({ revision: 4, answers: { model: 'VF 8' } });

    expect(created.status).toBe(201);
    expect(application.save.mock.calls[0][0]).toEqual(actor);
    expect(updated.status).toBe(200);
    expect(application.save.mock.calls[1]).toEqual([actor, { revision: 4, answers: { model: 'VF 8' }, draftId: assessmentId }]);
  });

  test('checks ownership before parsing or uploading evidence', async () => {
    const application = { requireOwner: jest.fn(async () => { throw Object.assign(new Error('hidden'), {
      code: 'ASSESSMENT_NOT_FOUND', statusCode: 404,
    }); }), uploadEvidence: jest.fn() };
    const upload = jest.fn((_req, _res, next) => next());
    const response = await request(makeApp(application, { upload })).post(`/api/v1/customer/vehicle-assessments/${assessmentId}/evidence`)
      .attach('file', Buffer.from('image bytes'), 'car.png').field('fieldId', 'front');

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('ASSESSMENT_NOT_FOUND');
    expect(application.requireOwner).toHaveBeenCalledWith(actor, assessmentId);
    expect(upload).not.toHaveBeenCalled();
    expect(application.uploadEvidence).not.toHaveBeenCalled();
  });

  test('attaches uploaded evidence to a draft without sending templateKey in the PATCH', async () => {
    const { application, answers } = applicationFixture({ evidence: true });
    const app = makeApp(application, { upload: createValuationUploadMiddleware() });
    const root = '/api/v1/customer/vehicle-assessments';
    const created = await request(app).post(root).send({ templateKey: 'GASOLINE', revision: 4, answers });
    expect(created.status).toBe(201);
    const path = `${root}/${created.body.data.id}`;

    const uploaded = await request(app).post(`${path}/evidence`)
      .field('fieldId', 'photo_damage')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'engine.png');
    expect(uploaded.status).toBe(201);
    const photoId = uploaded.body.data.id;

    const updated = await request(app).patch(path).send({ revision: 4, answers: { photo_damage: [photoId] } });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ templateKey: 'GASOLINE', answers: { ...answers, photo_damage: [photoId] } });
    const saved = await request(app).get(path);
    expect(saved.body.data.answers.photo_damage).toEqual([photoId]);
  });

  test('uploads evidence after owner check and streams only the authorized image', async () => {
    const bytes = Buffer.from('private image');
    const application = {
      requireOwner: jest.fn(async () => ({ id: assessmentId })),
      uploadEvidence: jest.fn(async (_actor, id, fieldId, file) => ({ id: 'evidence-1', fieldId, size: file.buffer.length })),
      readEvidence: jest.fn(async () => ({ bytes, contentType: 'image/png' })),
    };
    const upload = (_req, _res, next) => {
      _req.file = { buffer: bytes, mimetype: 'image/png' };
      _req.body = { fieldId: 'front' };
      next();
    };
    const app = makeApp(application, { upload });
    const uploaded = await request(app).post(`/api/v1/customer/vehicle-assessments/${assessmentId}/evidence`)
      .field('fieldId', 'front').attach('file', bytes, { filename: 'car.png', contentType: 'image/png' });
    const fetched = await request(app).get(`/api/v1/customer/vehicle-assessments/${assessmentId}/evidence/evidence-1`)
      .buffer(true).parse(parseBuffer);

    expect(uploaded.status).toBe(201);
    expect(application.uploadEvidence).toHaveBeenCalledWith(actor, assessmentId, 'front', expect.objectContaining({ mimetype: 'image/png' }));
    expect(fetched.status).toBe(200);
    expect(fetched.headers['cache-control']).toBe('private, no-store');
    expect(fetched.headers['x-content-type-options']).toBe('nosniff');
    expect(fetched.headers['content-type']).toContain('image/png');
    expect(Buffer.compare(fetched.body, bytes)).toBe(0);
  });

  test('exposes submission, eligibility and estimates only via the owning route context', async () => {
    const application = {
      submit: jest.fn(async (_actor, command) => ({ id: assessmentId, status: 'SUBMITTED', ...command })),
      getAssessment: jest.fn(async (_actor, id) => ({ id, status: 'DRAFT' })),
      getValuationForm: jest.fn(async (_actor, id) => ({ assessmentId: id, status: 'READY', fields: [] })),
      estimate: jest.fn(async (_actor, command) => ({ status: 'UNAVAILABLE', ...command })),
    };
    const root = `/api/v1/customer/vehicle-assessments/${assessmentId}`;
    const app = makeApp(application);
    const submitted = await request(app).post(`${root}/submit`).send({ revision: 4 });
    const assessment = await request(app).get(root);
    const form = await request(app).get(`${root}/valuation-form`);
    const estimate = await request(app).post(`${root}/valuations`).send({ attemptId: 'attempt-1', answers: {} });

    expect(submitted.status).toBe(200);
    expect(application.submit).toHaveBeenCalledWith(actor, { revision: 4, draftId: assessmentId });
    expect(assessment.body.data.status).toBe('DRAFT');
    expect(form.body.data.status).toBe('READY');
    expect(estimate.body.data.status).toBe('UNAVAILABLE');
    expect(application.estimate).toHaveBeenCalledWith(actor, { attemptId: 'attempt-1', answers: {}, assessmentId });
  });

  test('does not make customer data routes available without policy configuration or a customer profile', async () => {
    const unavailable = await request(makeApp(null)).get('/api/v1/customer/vehicle-assessments/templates/GASOLINE');
    const noCustomer = await request(makeApp({}, { customer: null })).get('/api/v1/customer/vehicle-assessments/templates/GASOLINE');

    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe('FEATURE_UNAVAILABLE');
    expect(noCustomer.status).toBe(403);
    expect(noCustomer.body.code).toBe('FORBIDDEN');
  });

  test('composes KAN-52 revision policy, owner-scoped persistence, internal prices and AI analysis', async () => {
    const { application, answers, stored } = applicationFixture();
    const template = await application.getTemplate(actor, 'GASOLINE');
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: template.revision, answers });
    const submitted = await application.submit(actor, { draftId: draft.id, revision: template.revision });
    const form = await application.getValuationForm(actor, draft.id);
    const result = await application.estimate(actor, { assessmentId: draft.id, attemptId: 'attempt-1', answers: {} });

    expect(template.criteria).toEqual([{ id: 'ENGINE', label: 'Động cơ', onsite: false }]);
    expect(submitted.assessment.status).toBe(PreliminaryAssessmentResult.NEEDS_INFORMATION);
    expect(form).toMatchObject({ status: 'READY', answers: { make: 'TrustCar', model: 'Model One' } });
    expect(result).toEqual(estimated);
    expect(await stored('attempt-1')).toMatchObject({ status: 'ESTIMATED', label: 'Giá bán tham khảo',
      range: { minVnd: 405000000, maxVnd: 415000000 } });
    await expect(application.getAssessment({ ...actor, customerId: 'other-customer' }, draft.id))
      .rejects.toMatchObject({ code: 'ASSESSMENT_NOT_FOUND' });
  });

  test('uses a cleared optional variant for pricing while preserving the original assessment', async () => {
    const { application, answers } = applicationFixture({ variant: '1.8V' });
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers });
    await application.submit(actor, { draftId: draft.id, revision: 4 });
    const app = makeApp(application);
    const path = `/api/v1/customer/vehicle-assessments/${draft.id}`;

    const original = await request(app).post(`${path}/valuations`).send({ attemptId: 'original', answers: {} });
    expect(original.body.data).toMatchObject({ status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA' });

    const cleared = await request(app).post(`${path}/valuations`).send({ attemptId: 'without-variant', answers: { variant: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toEqual(estimated);
    const saved = await application.getAssessment(actor, draft.id);
    expect(saved.submission.answers.variant).toBe('1.8V');
  });

  test('combines configured ReefAPI asking prices with TrustCar inventory and completed sales', async () => {
    const { SHOWROOM_LISTING, MARKET_ASKING } = ValuationPriceKind;
    const marketSample = { id: 'reef-1', source: 'reefapi-chotot', kind: MARKET_ASKING,
      priceBasis: 'FULL_PRICE', priceVnd: 430000000, observedAt: Date.parse('2026-11-30T07:00:00Z'),
      make: 'TrustCar', model: 'Model One', variant: undefined, year: 2022, mileage: 30000 };
    const marketPrices = { readComparables: jest.fn(async () => [marketSample]) };
    const { application, answers, stored } = applicationFixture({
      market: { enabled: true, maxAgeDays: 90, queryLimit: 10, detailLimit: 2, regionId: 13000 },
      marketPrices,
    });
    const template = await application.getTemplate(actor, 'GASOLINE');
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: template.revision, answers });
    await application.submit(actor, { draftId: draft.id, revision: template.revision });
    await application.estimate(actor, { assessmentId: draft.id, attemptId: 'market-attempt', answers: {} });
    const estimate = await stored('market-attempt');

    expect(estimate).toMatchObject({ status: 'ESTIMATED', range: { minVnd: 407500000, maxVnd: 422500000 } });
    expect(estimate.sources).toContainEqual({ source: 'reefapi-chotot', kind: MARKET_ASKING,
      observedAt: marketSample.observedAt });
    expect(marketPrices.readComparables).toHaveBeenCalledWith(expect.objectContaining({
      vehicle: { make: 'TrustCar', model: 'Model One', variant: undefined, year: 2022, mileage: 30000 },
      maxAgeMs: 90 * 86400000,
    }));

    const unavailableMarket = { readComparables: jest.fn(async () => { throw new Error('provider secret'); }) };
    const fallback = applicationFixture({
      market: { enabled: true, maxAgeDays: 90, queryLimit: 10, detailLimit: 2 },
      marketPrices: unavailableMarket,
    });
    const fallbackTemplate = await fallback.application.getTemplate(actor, 'GASOLINE');
    const fallbackDraft = await fallback.application.save(actor, { templateKey: 'GASOLINE',
      revision: fallbackTemplate.revision, answers: fallback.answers });
    await fallback.application.submit(actor, { draftId: fallbackDraft.id, revision: fallbackTemplate.revision });
    await expect(fallback.application.estimate(actor, { assessmentId: fallbackDraft.id,
      attemptId: 'internal-fallback', answers: {} })).resolves.toMatchObject({ status: 'ESTIMATED' });
  });

  test('distinguishes an unavailable market source from a successful empty search', async () => {
    const market = { enabled: true, maxAgeDays: 90, queryLimit: 10, detailLimit: 2 };
    const brokenSource = applicationFixture({ includeInternal: false, market,
      marketPrices: { readComparables: jest.fn(async () => { throw new Error('provider payload must stay private'); }) } });
    const brokenTemplate = await brokenSource.application.getTemplate(actor, 'GASOLINE');
    const brokenDraft = await brokenSource.application.save(actor, { templateKey: 'GASOLINE',
      revision: brokenTemplate.revision, answers: brokenSource.answers });
    await brokenSource.application.submit(actor, { draftId: brokenDraft.id, revision: brokenTemplate.revision });
    await expect(brokenSource.application.estimate(actor, {
      assessmentId: brokenDraft.id, attemptId: 'market-source-unavailable', answers: {},
    })).resolves.toMatchObject({ status: 'UNAVAILABLE', reason: 'VALUATION_PRICING_UNAVAILABLE' });

    const emptySearch = applicationFixture({ includeInternal: false, market,
      marketPrices: { readComparables: jest.fn(async () => []) } });
    const emptyTemplate = await emptySearch.application.getTemplate(actor, 'GASOLINE');
    const emptyDraft = await emptySearch.application.save(actor, { templateKey: 'GASOLINE',
      revision: emptyTemplate.revision, answers: emptySearch.answers });
    await emptySearch.application.submit(actor, { draftId: emptyDraft.id, revision: emptyTemplate.revision });
    await expect(emptySearch.application.estimate(actor, {
      assessmentId: emptyDraft.id, attemptId: 'market-search-empty', answers: {},
    })).resolves.toMatchObject({ status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA' });
  });

  test('estimates from three qualifying market listings with an empty showroom and applies the approved condition adjustment', async () => {
    const { MARKET_ASKING } = ValuationPriceKind;
    const samples = [400000000, 410000000, 420000000].map((priceVnd, index) => ({
      id: `asking-${index}`, source: 'reefapi-chotot', kind: MARKET_ASKING, priceBasis: 'FULL_PRICE',
      priceVnd, observedAt: Date.parse('2026-11-30T07:59:00Z'),
      make: 'TrustCar', model: 'Model One', year: 2022, mileage: 30000,
    }));
    const marketPrices = { readComparables: jest.fn().mockResolvedValueOnce(samples).mockResolvedValueOnce(samples.slice(0, 2)) };
    const { application, answers, stored } = applicationFixture({ sentWithRatings: true,
      includeInternal: false, minimumInternalSamples: 0, marketPrices,
      market: { enabled: true, maxAgeDays: 90, queryLimit: 10, detailLimit: 2 },
      conditionPricing: { maxDiscountBps: 800, rules: { ENGINE: { failDiscountBps: 800, allowDeclared: true } } },
      analysis: { explain: async () => ({ factors: [MARKET_ASKING, CONDITION_FACTOR] }) },
    });
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers: { ...answers, condition: 'fail' } });
    await application.submit(actor, { draftId: draft.id, revision: 4 });
    const postEstimate = attemptId => request(makeApp(application))
      .post(`/api/v1/customer/vehicle-assessments/${draft.id}/valuations`).send({ attemptId, answers: {} });

    const response = await postEstimate('market-only');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(estimated);
    const saved = await stored('market-only');
    expect(saved).toMatchObject({ status: 'ESTIMATED', label: 'Giá bán tham khảo',
      range: { minVnd: 372600000, maxVnd: 381800000 } });
    expect(saved.sources.map(source => source.kind)).toEqual([MARKET_ASKING, MARKET_ASKING, MARKET_ASKING]);
    const insufficient = await postEstimate('market-insufficient');
    expect(insufficient.body.data).toMatchObject({ status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA' });
  });

  test('adjusts the combined market and TrustCar range by saved condition and caps the discount', async () => {
    const marketPrices = { readComparables: jest.fn(async () => [{
      id: 'asking-1', source: 'reefapi-chotot', kind: ValuationPriceKind.MARKET_ASKING, priceBasis: 'FULL_PRICE',
      priceVnd: 430000000, observedAt: Date.parse('2026-11-30T07:59:00Z'),
      make: 'TrustCar', model: 'Model One', year: 2022, mileage: 30000,
    }]) };
    const { application, answers, analysis, stored } = applicationFixture({
      sentWithRatings: true, secondCriterion: true, marketPrices, market: { enabled: true, maxAgeDays: 90, queryLimit: 10, detailLimit: 2 },
      conditionPricing: { maxDiscountBps: 1000, rules: {
        ENGINE: { failDiscountBps: 800, allowDeclared: true }, BODY: { failDiscountBps: 500, allowDeclared: true },
      } },
    });
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4,
      answers: { ...answers, condition: 'fail', bodyCondition: 'fail' } });
    await application.submit(actor, { draftId: draft.id, revision: 4 });

    const path = `/api/v1/customer/vehicle-assessments/${draft.id}/valuations`;
    const app = makeApp(application);
    const response = await request(app).post(path).send({ attemptId: 'attempt-condition', answers: {} });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(estimated);
    expect(await stored('attempt-condition')).toMatchObject({
      status: 'ESTIMATED', label: 'Giá bán tham khảo', range: { minVnd: 366750000, maxVnd: 380250000 },
      explanation: expect.arrayContaining(['Điều chỉnh giảm 10% do các mục chưa đạt: Động cơ (tự khai), Thân vỏ (tự khai).']),
    });
    expect(analysis.explain).toHaveBeenCalledWith(expect.objectContaining({ condition: {
      discountBps: 1000,
      criteria: [
        { criterionId: 'ENGINE', outcome: 'FAIL', verification: 'DECLARATION', discountBps: 800 },
        { criterionId: 'BODY', outcome: 'FAIL', verification: 'DECLARATION', discountBps: 500 },
      ],
    } }));
    expect(marketPrices.readComparables.mock.calls[0][0].vehicle).not.toHaveProperty('condition');
    const replay = await request(app).post(path).send({ attemptId: 'attempt-condition', answers: { condition: 'pass' } });
    expect(replay.body).toEqual(response.body);
    expect(analysis.explain).toHaveBeenCalledTimes(1);
  });

  test.each([['photo_damage', true], ['photo_tires', false], [null, false]])(
    'evidence-backed failure affects price only when a photo for the criterion was submitted (%s)',
    async (photoField, qualifies) => {
      const { application, answers, analysis, stored } = applicationFixture({
        sentWithRatings: true, evidence: true, secondCriterion: true,
        conditionPricing: { maxDiscountBps: 1000, rules: { ENGINE: { failDiscountBps: 800 } } },
      });
      const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4,
        answers: { ...answers, condition: 'fail', bodyCondition: 'pass' } });
      if (photoField) {
        const photo = await application.uploadEvidence(actor, draft.id, photoField, { buffer: Buffer.from([1]) });
        const attach = application.save(actor, { draftId: draft.id, templateKey: 'GASOLINE', revision: 4,
          answers: { photo_damage: [photo.id] } });
        if (qualifies) await attach;
        else await expect(attach).rejects.toMatchObject({ code: 'ASSESSMENT_EVIDENCE_NOT_FOUND' });
      }
      await application.submit(actor, { draftId: draft.id, revision: 4 });
      await application.estimate(actor, { assessmentId: draft.id, attemptId: 'attempt-photo', answers: {} });
      const result = await stored('attempt-photo');
      expect(result).toMatchObject({ status: 'ESTIMATED', range: { minVnd: qualifies ? 372600000 : 405000000 } });
      expect(result.explanation.at(-1)).toContain(qualifies ? 'Điều chỉnh giảm 8%' : 'Chưa có đủ căn cứ cho: Động cơ');
      expect(analysis.explain.mock.calls[0][0].condition.criteria[0]).toMatchObject({
        outcome: qualifies ? 'FAIL' : 'UNVERIFIED', verification: 'EVIDENCE',
      });
    });

  test('requires an explicit policy for self-declared failures to affect the amount', async () => {
    const { application, answers, stored } = applicationFixture({ sentWithRatings: true });
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4,
      answers: { ...answers, condition: 'fail' } });
    await application.submit(actor, { draftId: draft.id, revision: 4 });
    await expect(application.estimate(actor, { assessmentId: draft.id, attemptId: 'uncorroborated', answers: {} }))
      .resolves.toEqual(estimated);
    expect(await stored('uncorroborated')).toMatchObject({ range: { minVnd: 405000000 } });
  });

  test('blocks pricing when the showroom has not configured condition rules for the revision', async () => {
    const { application, answers, analysis } = applicationFixture({ conditionPricing: null });
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers });
    await application.submit(actor, { draftId: draft.id, revision: 4 });
    await expect(application.getValuationForm(actor, draft.id)).resolves.toMatchObject({
      status: 'BLOCKED', reason: 'VALUATION_POLICY_UNAVAILABLE',
    });
    await expect(application.estimate(actor, { assessmentId: draft.id, attemptId: 'condition-missing', answers: {} }))
      .resolves.toMatchObject({ status: 'BLOCKED', reason: 'VALUATION_POLICY_UNAVAILABLE' });
    expect(analysis.explain).not.toHaveBeenCalled();
  });

  test.each([
    { policyVersion: 'price-v1' },
    { policyVersion: 'previous-price-policy', condition: { maxDiscountBps: 800, criteria: [] } },
  ])('requests a new attempt for an unfinished snapshot under an obsolete policy (%j)', async snapshot => {
    const { application, answers, valuationAttempts } = applicationFixture();
    const draft = await application.save(actor, { templateKey: 'GASOLINE', revision: 4, answers });
    await application.submit(actor, { draftId: draft.id, revision: 4 });
    const attemptId = 'legacy-incomplete';
    await valuationAttempts.insertOne({
      _id: JSON.stringify([actor.customerId, draft.id, attemptId]),
      id: attemptId, ownerId: actor.customerId, assessmentId: draft.id, snapshot,
    });
    await expect(application.estimate(actor, { assessmentId: draft.id, attemptId, answers: {} }))
      .resolves.toEqual({ status: 'BLOCKED', reason: 'VALUATION_CONDITION_RESTART_REQUIRED' });
  });
});
