import { describe, expect, jest, test } from '@jest/globals';
import { photoSizeOf } from '../src/utils/photoSize.js';
import { ValuationPriceKind } from '../src/helpers/customer_cpo/domain/valuationPricing.js';
import { createCloudinaryValuationMedia } from '../src/helpers/customer_cpo/valuationEvidence.js';
import { createInternalPriceRepository } from '../src/repositories/customer_cpo/internalPriceRepository.js';
import { createOllamaValuationAnalysis } from '../src/helpers/customer_cpo/ollamaValuationAnalysis.js';
import { createConfiguredGeminiValuationAnalysis } from '../src/helpers/customer_cpo/geminiValuationAnalysis.js';
import { createValuationPersistence } from '../src/repositories/customer_cpo/valuationPersistence.js';
import { createEstimateSalePrice } from '../src/helpers/customer_cpo/usecases/estimateSalePrice.js';

const { SHOWROOM_LISTING, COMPLETED_SALE, MARKET_ASKING } = ValuationPriceKind;
const asOf = Date.parse('2026-11-30T08:00:00Z');
const vehicle = { make: 'VinFast', model: 'Lux SA2.0', variant: 'Tiêu chuẩn', year: 2021, mileage: 52000 };
const query = { vehicle, asOf, listingMaxAgeMs: 86400000, saleMaxAgeMs: 86400000, yearRadius: 1, limit: 5, maxTimeMS: 800 };
const owner = { id: 'user-1', customerId: 'customer-1' };
const scope = { assessmentId: 'assessment-1', ownerId: owner.customerId, attemptId: 'attempt-1' };
const price = { method: 'COMPARABLE_VEHICLES', range: { minVnd: 440000000, maxVnd: 470000000 },
  evidenceCounts: { [SHOWROOM_LISTING]: 1, [COMPLETED_SALE]: 1 } };

describe('Gemini valuation analysis', () => {
  const env = {
    CHAT_LLM_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    CHAT_LLM_API_KEY: 'fixture',
    CHAT_LLM_MODEL: 'gemini-fixture',
  };
  const criterion = { criterionId: 'ENGINE', outcome: 'FAIL', verification: 'EVIDENCE', discountBps: 800 };
  const condition = { discountBps: 800, criteria: [criterion] };
  const factors = [COMPLETED_SALE, 'VEHICLE_CONDITION'];
  const response = (content, finish_reason = 'stop') => ({
    ok: true,
    json: async () => ({ choices: [{ finish_reason, message: { content } }] }),
  });

  test('uses the configured Gemini credential at the fixed host and sends only valuation factors', async () => {
    const fetchImpl = jest.fn(async () => response(JSON.stringify({ factors })));
    const analysis = createConfiguredGeminiValuationAnalysis(env, fetchImpl);
    await expect(analysis.explain({ ...price, ownerId: 'private-user', condition: {
      ...condition, criteria: [{ ...criterion, label: 'private-label', photo: 'private-photo' }],
    } })).resolves.toEqual({ factors });
    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fixture' } });
    const body = JSON.parse(request.body);
    expect(body).toMatchObject({ model: 'gemini-fixture', response_format: { type: 'json_schema' } });
    expect(JSON.parse(body.messages[1].content)).toEqual({ ...price, condition });
  });

  test('requires Gemini settings and prefers a configured valuation key', async () => {
    const fetchImpl = jest.fn(async () => response(JSON.stringify({ factors })));
    expect(createConfiguredGeminiValuationAnalysis({ ...env, CHAT_LLM_BASE_URL: 'https://api.groq.com/openai/v1' }, fetchImpl))
      .toBeNull();
    const analysis = createConfiguredGeminiValuationAnalysis({ ...env, TRUSTCAR_CPO_GEMINI_API_KEY: 'valuation-fixture' }, fetchImpl);
    await analysis.explain({ ...price, condition });
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer valuation-fixture');
  });

  test.each([
    ['gemini-2.0-flash', undefined],
    ['gemini-2.5-flash', 'none'],
    ['gemini-2.5-flash-lite', 'none'],
    ['gemini-2.5-pro', 'low'],
    ['gemini-3-flash-preview', 'low'],
    ['gemini-4-hydrogen', 'low'],
  ])('fits the valuation JSON in a bounded completion for %s', async (model, reasoningEffort) => {
    const fetchImpl = jest.fn(async () => response(JSON.stringify({ factors })));
    const analysis = createConfiguredGeminiValuationAnalysis({ ...env, TRUSTCAR_CPO_GEMINI_MODEL: model }, fetchImpl);
    await expect(analysis.explain({ ...price, condition })).resolves.toEqual({ factors });

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toMatchObject({ model, max_completion_tokens: 2048 });
    if (reasoningEffort === undefined) {
      expect(body).not.toHaveProperty('reasoning_effort');
    } else {
      expect(body.reasoning_effort).toBe(reasoningEffort);
    }
  });

  test.each([
    response('{'),
    response(JSON.stringify({ factors: [COMPLETED_SALE] })),
    response(JSON.stringify({ factors }), 'length'),
    { ok: false },
  ])('rejects an incomplete or unsupported provider result', async payload => {
    const fetchImpl = jest.fn(async () => payload);
    const analysis = createConfiguredGeminiValuationAnalysis(env, fetchImpl);
    await expect(analysis.explain({ ...price, condition })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['temporary provider error', () => ({ ok: false, status: 503, headers: new Headers({ 'Retry-After': '0' }) })],
    ['rate limit', () => ({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '0' }) })],
    ['timeout', () => { throw new DOMException('fixture timeout', 'TimeoutError'); }],
  ])('retries a %s once using the same evidence', async (_name, failOnce) => {
    const fetchImpl = jest.fn().mockImplementationOnce(failOnce)
      .mockResolvedValueOnce(response(JSON.stringify({ factors })));
    const analysis = createConfiguredGeminiValuationAnalysis(env, fetchImpl);
    await expect(analysis.explain({ ...price, condition })).resolves.toEqual({ factors });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1].body).toBe(fetchImpl.mock.calls[0][1].body);
  });

  test('caps retry attempts and skips a delay outside the analysis budget', async () => {
    const limited = status => new Response(null, { status, headers: { 'Retry-After': status === 429 ? '60' : '0' } });
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(limited(503)).mockResolvedValueOnce(limited(503))
      .mockResolvedValueOnce(limited(429));
    const analysis = createConfiguredGeminiValuationAnalysis(env, fetchImpl);
    await expect(analysis.explain({ ...price, condition })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await expect(analysis.explain({ ...price, condition })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});

function priceFixture() {
  const listing = { ...vehicle, _id: 'car-1', price: 470000000 };
  const completed = { _id: 'sale-1', finalPrice: 440000000, saleDate: new Date(asOf - 1000), vehicle };
  const cursor = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
    maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([listing]) };
  const aggregate = { option: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([completed]) };
  const cars = { collection: { name: 'cars' }, find: jest.fn(() => cursor) };
  const sales = { aggregate: jest.fn(() => aggregate) };
  return { cars, sales, cursor, aggregate, prices: createInternalPriceRepository({ cars, sales }) };
}

function fakeCollection() {
  const records = new Map();
  const find = filter => {
    const record = records.get(filter._id);
    if (record && Object.entries(filter).every(([key, value]) => record[key] === value)) return record;
    return null;
  };
  return {
    findOne: jest.fn(async filter => structuredClone(find(filter))),
    insertOne: jest.fn(async record => { records.set(record._id, structuredClone(record)); }),
    findOneAndUpdate: jest.fn(async (filter, update, options) => {
      let record = find(filter);
      if (!record && options.upsert) {
        if (records.has(filter._id)) throw Object.assign(new Error('Duplicate fixture key'), { code: 11000 });
        record = { ...filter, ...structuredClone(update.$setOnInsert) };
        records.set(record._id, record);
      }
      if (!record) return null;
      Object.assign(record, structuredClone(update.$set ?? {}));
      if (update.$inc) record.version += update.$inc.version;
      return structuredClone(record);
    }),
  };
}

function storeFixture() {
  const assessments = fakeCollection();
  const valuationAttempts = fakeCollection();
  const stores = createValuationPersistence({ assessments, valuationAttempts, makeId: () => scope.assessmentId });
  return { assessments, valuationAttempts, ...stores };
}

async function createDraft(drafts) {
  return drafts.create({ ownerId: owner.customerId, status: 'DRAFT', templateKey: 'GASOLINE', revision: 2, answers: {} });
}

function ollamaFixture(content = JSON.stringify({ factors: [COMPLETED_SALE, SHOWROOM_LISTING] })) {
  const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => ({ message: { content } }) }));
  return { fetchImpl, analysis: createOllamaValuationAnalysis({ model: 'fixture-model', timeoutMs: 500,
    maxOutputTokens: 128, fetchImpl }) };
}

describe('Customer CPO live valuation adapters', () => {
  test('scopes and bounds the history cursors before reading records', async () => {
    const toArray = jest.fn(async () => []);
    const assessments = { find: jest.fn(() => ({ toArray })) };
    const valuationAttempts = { findOne: jest.fn(async () => null) };
    const { drafts, attempts } = createValuationPersistence({ assessments, valuationAttempts });
    const before = { submittedAt: '2026-11-30T08:00:00.000Z', id: 'assessment-b' };

    await expect(drafts.listSubmittedByOwner({ ownerId: 'owner-a', before, limit: 13 })).resolves.toEqual([]);
    expect(assessments.find).toHaveBeenCalledWith({
      ownerId: 'owner-a', status: 'SUBMITTED', submittedAt: { $type: 'string' }, revisionOf: null,
      $or: [
        { submittedAt: { $lt: before.submittedAt } },
        { submittedAt: before.submittedAt, _id: { $lt: before.id } },
      ],
    }, {
      projection: {
        templateKey: 1, submittedAt: 1, 'submission.assessment.status': 1,
        'submission.answers.make': 1, 'submission.answers.model': 1, 'submission.answers.variant': 1,
        'submission.answers.year': 1, 'submission.answers.mileage': 1,
      },
      sort: { submittedAt: -1, _id: -1 }, limit: 13, maxTimeMS: 800,
    });
    await expect(attempts.findLatestCompleted({ assessmentId: 'assessment-a', ownerId: 'owner-a' })).resolves.toBeNull();
    expect(valuationAttempts.findOne).toHaveBeenCalledWith({
      assessmentId: 'assessment-a', ownerId: 'owner-a', result: { $ne: null },
    }, {
      projection: { 'snapshot.priceType': 1, result: 1 },
      sort: { 'result.pricing.asOf': -1, _id: -1 }, maxTimeMS: 800,
    });
  });

  test('reads a private photo through the signed CDN address, resized when a size is asked for', async () => {
    const webp = Buffer.from('RIFF0000WEBPVP8 ');
    const { v2: cloudinary } = await import('cloudinary');
    cloudinary.config({ cloud_name: 'fixture', api_key: 'key', api_secret: 'secret' });
    const fetchImpl = jest.fn(async () => ({ ok: true, headers: { get: () => String(webp.length) }, arrayBuffer: async () => Uint8Array.from(webp).buffer }));
    const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 500, fetchImpl });

    expect(await media.read({ publicId: 'folder/photo-1', format: 'jpeg' }, 'thumb')).toEqual({ bytes: webp, contentType: 'image/webp' });
    expect(await media.read({ publicId: 'folder/photo-1', format: 'webp' })).toEqual({ bytes: webp, contentType: 'image/webp' });
    const [[thumb], [original]] = fetchImpl.mock.calls;
    expect(thumb).toMatch(/^https:\/\/res\.cloudinary\.com\/fixture\/image\/authenticated\/s--[^/]+--\/c_limit,q_auto,w_480\/v1\/folder\/photo-1\.webp(\?|$)/);
    expect(original).toMatch(/\/image\/authenticated\/s--[^/]+--\/v1\/folder\/photo-1\.webp(\?|$)/);
  });

  test('reads the original through the download API when the CDN cannot answer', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const cloudinary = { url: () => 'https://cdn.example/photo', utils: { private_download_url: () => 'https://api.example/photo' } };
    const fetchImpl = jest.fn(async url => (url.startsWith('https://cdn') ? { ok: false } : {
      ok: true, headers: { get: () => null }, arrayBuffer: async () => Uint8Array.from(png).buffer,
    }));
    const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 500, fetchImpl });
    expect(await media.read({ publicId: 'photo-1', format: 'png' }, 'thumb')).toEqual({ bytes: png, contentType: 'image/png' });
  });

  test('keeps the original photo for an unknown size', () => {
    expect(photoSizeOf({ size: 'thumb' })).toBe('thumb');
    for (const query of [undefined, {}, { size: 'huge' }, { size: 'toString' }, { size: ['thumb'] }]) expect(photoSizeOf(query)).toBeUndefined();
  });

  test('stores authenticated images and retrieves them only through a signed private URL', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const signedUrl = 'https://media.example/private-image';
    const cloudinary = {
      uploader: {
        upload_stream: jest.fn((options, callback) => ({ end: () => callback(null, {
          type: 'authenticated', format: 'png', public_id: 'trustcar/customer-assessments/evidence-1',
        }) })),
        destroy: jest.fn(async () => ({ result: 'ok' })),
      },
      utils: { private_download_url: jest.fn(() => signedUrl) },
    };
    const fetchImpl = jest.fn(async url => ({ ok: true, headers: { get: () => String(png.length) },
      arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) }));
    const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 500, fetchImpl });

    const asset = await media.put('evidence-1', png);
    const image = await media.read(asset);
    await media.remove(asset);

    expect(cloudinary.uploader.upload_stream).toHaveBeenCalledWith(expect.objectContaining({ type: 'authenticated',
      resource_type: 'image', overwrite: false, public_id: 'trustcar/customer-assessments/evidence-1' }), expect.any(Function));
    expect(cloudinary.utils.private_download_url).toHaveBeenCalledWith(
      'trustcar/customer-assessments/evidence-1', 'png', expect.objectContaining({ type: 'authenticated' }),
    );
    expect(fetchImpl).toHaveBeenCalledWith(signedUrl, expect.objectContaining({ redirect: 'error' }));
    expect(image).toEqual({ bytes: png, contentType: 'image/png' });
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith(
      'trustcar/customer-assessments/evidence-1', expect.objectContaining({ type: 'authenticated' }),
    );
  });

  test('rejects bytes that are not a supported image before calling Cloudinary', async () => {
    const cloudinary = { uploader: { upload_stream: jest.fn() }, utils: {} };
    const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 500 });
    await expect(media.put('evidence-1', Buffer.from('not an image')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    expect(cloudinary.uploader.upload_stream).not.toHaveBeenCalled();
  });

  test('limits public listing and completed sale queries and normalizes separate source types', async () => {
    const { prices, cars, sales, cursor, aggregate } = priceFixture();
    const results = await prices.readComparables(query);
    expect(cars.find).toHaveBeenCalledWith({
      make: { $regex: '^VinFast$', $options: 'i' }, model: expect.objectContaining({ $options: 'i' }),
      $or: [
        { variant: expect.objectContaining({ $options: 'i' }) },
        { model: expect.objectContaining({ $options: 'i' }), variant: { $in: [null, ''] } },
      ],
      year: { $gte: 2020, $lte: 2022 }, status: 'AVAILABLE', isActive: true, price: { $gt: 0 },
      listedDate: { $gte: new Date(asOf - query.listingMaxAgeMs), $lte: new Date(asOf) },
    }, { make: 1, model: 1, variant: 1, year: 1, mileage: 1, price: 1 });
    const pipeline = sales.aggregate.mock.calls[0][0];
    expect(pipeline[0]).toEqual({ $match: {
      status: 'COMPLETED', saleDate: { $gte: new Date(asOf - query.saleMaxAgeMs), $lte: new Date(asOf) },
      finalPrice: { $gt: 0 },
    } });
    expect(pipeline[2]).toEqual({ $project: { carId: 1, finalPrice: 1, saleDate: 1 } });
    expect(pipeline[3].$lookup).toMatchObject({ from: 'cars', localField: 'carId', foreignField: '_id' });
    expect(pipeline.at(-1)).toEqual({ $limit: 5 });
    expect(cursor.limit).toHaveBeenCalledWith(5);
    expect(cursor.maxTimeMS).toHaveBeenCalledWith(800);
    expect(aggregate.option).toHaveBeenCalledWith({ maxTimeMS: 800 });
    expect(results).toEqual([
      { ...vehicle, id: 'car-1', source: 'showroom-inventory', kind: SHOWROOM_LISTING, priceBasis: 'FULL_PRICE',
        priceVnd: 470000000, observedAt: asOf },
      { ...vehicle, id: 'sale-1', source: 'showroom-sales', kind: COMPLETED_SALE, priceBasis: 'FULL_PRICE',
        priceVnd: 440000000, observedAt: asOf - 1000 },
    ]);
  });

  test('matches a recorded make and trim with anchored model names for both internal sources', async () => {
    const { prices, cars, sales, cursor, aggregate } = priceFixture();
    const requested = { make: 'Kia', model: 'Sorento', variant: 'Signature', year: 2022, mileage: 80000 };
    const legacy = { ...requested, make: 'KIA', model: 'KIA SORENTO SIGNATURE', variant: null };
    const wrong = [
      { ...legacy, model: 'Kia Sorento Premium' },
      { ...legacy, model: 'Kia Sorento Signature Plus' },
      { ...legacy, variant: 'Premium' },
      { ...legacy, model: 'Sorento', variant: null },
    ];
    cursor.lean.mockResolvedValueOnce([legacy, ...wrong].map((record, index) => ({ ...record, _id: 'car-' + index, price: 825000000 })));
    aggregate.exec.mockResolvedValueOnce([{ _id: 'sale-kia', vehicle: legacy, saleDate: new Date(asOf), finalPrice: 810000000 }]);

    const result = await prices.readComparables({ ...query, vehicle: requested });
    expect(result).toEqual([
      expect.objectContaining({ ...requested, id: 'car-0', kind: SHOWROOM_LISTING }),
      expect.objectContaining({ ...requested, id: 'sale-kia', kind: COMPLETED_SALE }),
    ]);
    const filter = cars.find.mock.calls[0][0];
    const modelRegex = new RegExp(filter.model.$regex, filter.model.$options);
    expect(modelRegex.test('KIA SORENTO SIGNATURE')).toBe(true);
    expect(modelRegex.test('Sorento')).toBe(true);
    expect(modelRegex.test('KIA SORENTO SIGNATURE PLUS')).toBe(false);
    expect(modelRegex.test('KIA SORENTO PREMIUM')).toBe(false);
    expect(sales.aggregate.mock.calls[0][0][3].$lookup.pipeline[0].$match.model).toEqual(filter.model);
  });

  test('rejects a non-scalar model and an invalid query budget before reading the database', async () => {
    const { prices, cars, sales } = priceFixture();
    await expect(prices.readComparables({ ...query, vehicle: { ...vehicle, model: [] } })).rejects.toThrow(TypeError);
    await expect(prices.readComparables({ ...query, maxTimeMS: 0 })).rejects.toThrow(TypeError);
    expect(cars.find).not.toHaveBeenCalled();
    expect(sales.aggregate).not.toHaveBeenCalled();
  });

  test('scopes drafts by owner and keeps the first submitted snapshot for the same version', async () => {
    const { drafts, assessments } = storeFixture();
    const draft = await createDraft(drafts);
    expect(draft).toMatchObject({ id: scope.assessmentId, ownerId: scope.ownerId, version: 1 });
    await expect(drafts.findByOwner(draft.id, 'different-owner')).resolves.toBeNull();
    const submission = { answers: { mileage: 52000 }, evidenceIds: [], assessment: { status: 'ELIGIBLE' } };
    const changes = { status: 'SUBMITTED', submittedAt: new Date(asOf).toISOString(), submittedBy: owner.id, submission };
    const [first, conflict] = await Promise.all([
      drafts.updateIfCurrent(draft, changes),
      drafts.updateIfCurrent(draft, { answers: { mileage: 0 } }),
    ]);
    expect(first).toMatchObject({ ...changes, revision: draft.revision, version: 2 });
    expect(conflict).toBeNull();
    await expect(drafts.updateIfCurrent(first, { answers: {} })).resolves.toBeNull();
    expect(assessments.findOneAndUpdate).toHaveBeenCalledTimes(2);
    await expect(drafts.findByOwner(draft.id, draft.ownerId)).resolves.toEqual(first);
  });

  test('uses the same stored attempt during retries and saves only the first result', async () => {
    const { attempts, valuationAttempts } = storeFixture();
    const input = { answers: { mileage: 52000 }, vehicle, policyVersion: 'version-1' };
    const [first, replay] = await Promise.all([
      attempts.startIfAbsent(scope, input),
      attempts.startIfAbsent(scope, { ...input, policyVersion: 'version-2' }),
    ]);
    expect(first).toMatchObject({ id: scope.attemptId, ownerId: scope.ownerId, snapshot: input, result: null });
    expect(replay).toEqual(first);
    valuationAttempts.findOneAndUpdate.mockRejectedValueOnce(Object.assign(new Error('Racing upsert'), { code: 11000 }));
    await expect(attempts.startIfAbsent(scope, input)).resolves.toEqual(first);
    const [saved, winner] = await Promise.all([
      attempts.saveResultIfAbsent(scope, { factors: [SHOWROOM_LISTING] }),
      attempts.saveResultIfAbsent(scope, { factors: [COMPLETED_SALE] }),
    ]);
    expect(saved.result).toEqual({ factors: [SHOWROOM_LISTING] });
    expect(winner).toEqual(saved);
    await expect(attempts.find({ ...scope, ownerId: 'another-owner' })).resolves.toBeNull();
  });

  test('sends aggregate evidence only and expects JSON from loopback Ollama', async () => {
    const { fetchImpl, analysis } = ollamaFixture();
    await expect(analysis.explain({ ...price, ownerId: 'private-owner', photos: ['private-photo'],
      evidenceCounts: { ...price.evidenceCounts, extra: 'private-count' } }))
      .resolves.toEqual({ factors: [COMPLETED_SALE, SHOWROOM_LISTING] });
    const [url, request] = fetchImpl.mock.calls[0];
    const body = JSON.parse(request.body);
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(request).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(request.signal.aborted).toBe(false);
    expect(body).toMatchObject({ stream: false, model: 'fixture-model', options: { num_predict: 128 },
      format: { type: 'object', required: ['factors'], additionalProperties: false } });
    expect(JSON.parse(body.messages[1].content)).toEqual(price);
  });

  test('lets Ollama select a normalized condition factor without forwarding labels, answers or images', async () => {
    const { analysis, fetchImpl } = ollamaFixture(JSON.stringify({ factors: [COMPLETED_SALE, 'VEHICLE_CONDITION'] }));
    const criterion = { criterionId: 'ENGINE', outcome: 'FAIL', verification: 'EVIDENCE', discountBps: 800 };
    await expect(analysis.explain({ ...price, condition: {
      discountBps: 800, criteria: [{ ...criterion, label: 'private-label', evidenceId: 'private-photo' }],
      answers: { engine: 'private-answer' },
    } })).resolves.toEqual({ factors: [COMPLETED_SALE, 'VEHICLE_CONDITION'] });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(JSON.parse(body.messages[1].content)).toEqual({
      ...price, condition: { discountBps: 800, criteria: [criterion] },
    });
    expect(body.format.properties.factors.items.enum).toContain('VEHICLE_CONDITION');
  });

  test('rejects analysis that omits the condition factor when condition was applied', async () => {
    const { analysis } = ollamaFixture();
    await expect(analysis.explain({ ...price, condition: {
      discountBps: 800, criteria: [{ criterionId: 'ENGINE', outcome: 'FAIL', verification: 'EVIDENCE', discountBps: 800 }],
    } })).resolves.toBeNull();
  });

  test.each([
    'not JSON',
    JSON.stringify({ factors: [MARKET_ASKING] }),
    JSON.stringify({ factors: [COMPLETED_SALE, COMPLETED_SALE] }),
    JSON.stringify({ factors: [COMPLETED_SALE], price: 1 }),
  ])('discards malformed or unsupported Ollama output', async content => {
    const { analysis } = ollamaFixture(content);
    await expect(analysis.explain(price)).resolves.toBeNull();
  });

  test('returns unavailable on provider HTTP errors and timeouts', async () => {
    const { fetchImpl, analysis } = ollamaFixture();
    fetchImpl.mockResolvedValueOnce({ ok: false, status: 429 });
    fetchImpl.mockRejectedValueOnce(new Error('private timeout'));
    await expect(analysis.explain(price)).resolves.toBeNull();
    await expect(analysis.explain(price)).resolves.toBeNull();
  });

  test('runs the existing pricing use case with the three adapters and replays a saved result', async () => {
    const { drafts, attempts } = storeFixture();
    const { analysis, fetchImpl } = ollamaFixture();
    const { prices, cars } = priceFixture();
    const draft = await createDraft(drafts);
    await drafts.updateIfCurrent(draft, { status: 'SUBMITTED', submittedAt: new Date(asOf).toISOString(),
      submittedBy: owner.id, submission: { assessment: { status: 'ELIGIBLE' }, evidenceIds: [], answers: {} } });
    const policy = {
      version: 'version-1', minimumSamples: 2,
      sources: [
        { id: 'showroom-inventory', kind: SHOWROOM_LISTING, maxAgeMs: 86400000 },
        { id: 'showroom-sales', kind: COMPLETED_SALE, maxAgeMs: 86400000 },
      ],
      matchesVehicle: (requested, sample) => requested.model === sample.model,
      estimateRange: (_vehicle, samples) => ({ minVnd: Math.min(...samples.map(sample => sample.priceVnd)),
        maxVnd: Math.max(...samples.map(sample => sample.priceVnd)) }),
    };
    const estimate = createEstimateSalePrice({
      drafts, attempts, analysis, now: () => asOf,
      checkValuationEligibility: async () => ({ eligible: true, answers: { mileage: 52000 } }),
      prepareInputs: async () => ({ vehicle, policyVersion: policy.version }),
      prices: { load: async () => ({ samples: await prices.readComparables(query), policy }) },
    });
    const command = { assessmentId: scope.assessmentId, attemptId: scope.attemptId };
    const result = await estimate(owner, command);
    expect(result).toMatchObject({ status: 'ESTIMATED', label: 'Giá bán tham khảo', range: price.range, asOf });
    expect(result.sources.map(({ kind }) => kind)).toEqual([SHOWROOM_LISTING, COMPLETED_SALE]);
    await expect(estimate(owner, command)).resolves.toEqual(result);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(cars.find).toHaveBeenCalledTimes(1);
  });
});
