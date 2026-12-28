import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createCustomerValuationRouter, createValuationUploadMiddleware } from '../src/app/customer_valuations/router.js';
import { createCustomerValuationApplication } from '../src/app/customer_valuations/service.js';
import { PHOTO_CATALOG } from '../src/helpers/customer_cpo/domain/photoCatalog.js';

const root = '/api/v1/customer/vehicle-assessments';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const requiredIds = PHOTO_CATALOG.filter(({ required }) => required).map(({ id }) => id);
const field = (id, type, config) => ({ id, label: id, type, required: true, config });
const answers = { make: 'TrustCar', model: 'Model One', year: 2022, mileage: 30000, engine: 'good' };

const vehicle = [field('make', 'TEXT', { maxLength: 60 }), field('model', 'TEXT', { maxLength: 60 }),
  field('year', 'NUMBER', { min: 1900 }), field('mileage', 'NUMBER', { min: 0 })];
const policy = templateKey => ({
  templateKey, revision: 1, version: `p-${templateKey}`, minimumScore: 0, minimumCompleteness: 0,
  allowedAssessmentStatuses: ['PRELIMINARY_ELIGIBLE'], valuationFields: vehicle,
  fields: [...vehicle, field('engine', 'SINGLE_CHOICE', { options: [
    { id: 'good', label: 'Tốt', result: 'PASS' }, { id: 'bad', label: 'Không tốt', result: 'FAIL' }] })],
  criteria: { ENGINE: { verification: 'EVIDENCE', required: true, excludesOnFail: false, maxPoints: 1,
    answerField: 'engine', evidenceField: 'photo_engine_bay' } },
});
const policyConfig = {
  pricingVersion: 'v1', policies: [policy('GASOLINE'), policy('ELECTRIC')],
  pricing: { minimumSamples: 3, minimumInternalSamples: 1, listingMaxAgeDays: 90, saleMaxAgeDays: 180, yearRadius: 1,
    mileageToleranceKm: 30000, lowerPercentile: 0.25, upperPercentile: 0.75, queryLimit: 100, maxTimeMs: 800 },
};

/** Supports only the updates the draft and photo adapters send. */
function fakeAssessments() {
  const records = new Map();
  const find = filter => [...records.values()].find(record => Object.entries(filter).every(([key, value]) => record[key] === value));
  function apply(record, { $set = {}, $push = {}, $pull = {}, $inc = {} }) {
    Object.assign(record, structuredClone($set));
    for (const [key, value] of Object.entries($push)) record[key] = [...(record[key] ?? []), structuredClone(value)];
    for (const [path, value] of Object.entries($pull)) {
      const [key, child] = path.split('.');
      const owner = child ? record[key] : record;
      owner[child ?? key] = owner[child ?? key].filter(item => (typeof value === 'object' ? item.id !== value.id : item !== value));
    }
    for (const [key, value] of Object.entries($inc)) record[key] += value;
  }
  return {
    records,
    findOne: async filter => structuredClone(find(filter) ?? null),
    insertOne: async record => records.set(record._id, structuredClone(record)),
    updateOne: async (filter, update) => {
      const record = find(filter);
      if (record) apply(record, update);
      return { matchedCount: record ? 1 : 0 };
    },
    findOneAndUpdate: async (filter, update) => {
      const record = find(filter);
      if (record) apply(record, update);
      return structuredClone(record ?? null);
    },
  };
}

function setup() {
  let sequence = 0;
  const assessments = fakeAssessments();
  const media = { put: jest.fn(async id => ({ publicId: `p/${id}`, format: 'png' })), read: jest.fn(), remove: jest.fn(async () => {}) };
  const revision = async templateKey => ({ templateKey, revision: 1, groups: [{ key: 'ENGINE', label: 'Động cơ' }] });
  const application = createCustomerValuationApplication({
    assessments, valuationAttempts: {}, revisions: { findCurrent: revision, findRevision: revision }, cars: {}, sales: {},
    media, policyConfig, analysis: null, makeId: () => `id-${++sequence}`,
  });
  const app = express();
  app.use(express.json());
  app.use(root, createCustomerValuationRouter({
    auth: [(req, _res, next) => {
      const customer = req.get('x-customer') ?? 'customer-1';
      Object.assign(req, { userId: `user-of-${customer}`, user: { customer } });
      next();
    }],
    getApplication: () => application, upload: createValuationUploadMiddleware(),
  }));
  const client = request(app);
  return {
    client, assessments, media,
    create: async (templateKey = 'GASOLINE') => (await client.post(root).send({ templateKey, revision: 1, answers })).body.data.id,
    upload: (id, fieldId) => client.post(`${root}/${id}/evidence`).field('fieldId', fieldId).attach('file', png, 'car.png'),
    attach: (id, photos) => client.patch(`${root}/${id}`).send({ revision: 1, answers: photos }),
    submit: id => client.post(`${root}/${id}/submit`).send({ revision: 1 }),
  };
}

describe('Photos of the first assessment', () => {
  let api;
  beforeEach(() => { api = setup(); });

  async function uploadAll(id, except = []) {
    const photos = {};
    for (const fieldId of requiredIds) {
      if (!except.includes(fieldId)) photos[fieldId] = [(await api.upload(id, fieldId)).body.data.id];
    }
    await api.attach(id, photos);
    return photos;
  }

  test.each(['GASOLINE', 'ELECTRIC'])('%s: names each missing photo, then accepts the complete set', async templateKey => {
    const id = await api.create(templateKey);
    const none = await api.submit(id);
    expect(none.status).toBe(422);
    expect(none.body).toMatchObject({ success: false, code: 'ASSESSMENT_PHOTOS_REQUIRED', message: 'Còn thiếu ảnh bắt buộc.' });
    expect(none.body.errors.map(({ field: name }) => name)).toEqual(requiredIds);

    const photos = await uploadAll(id);
    for (const missing of requiredIds) {
      await api.attach(id, { [missing]: null });
      expect((await api.submit(id)).body.errors).toEqual([expect.objectContaining({ field: missing })]);
      await api.attach(id, { [missing]: photos[missing] });
    }
    expect(api.assessments.records.get(id).status).toBe('DRAFT');
    const done = await api.submit(id);
    expect(done.status).toBe(200);
    expect(done.body.data.assessment.status).toBe('PRELIMINARY_ELIGIBLE');
  });

  test('does not accept a photo under another item, even if it is already in the draft', async () => {
    const id = await api.create();
    const photos = await uploadAll(id, ['photo_rear']);
    const moved = await api.attach(id, { photo_front: null, photo_rear: photos.photo_front });
    expect(moved.status).toBe(404);
    expect(moved.body.code).toBe('ASSESSMENT_EVIDENCE_NOT_FOUND');
    const shared = await api.attach(id, { photo_rear: photos.photo_front });
    expect(shared.status).toBe(422);

    Object.assign(api.assessments.records.get(id).answers, { photo_front: ['x'], photo_rear: photos.photo_front });
    expect((await api.submit(id)).status).toBe(404);
    expect(api.assessments.records.get(id).status).toBe('DRAFT');
  });

  test('refuses photos over the limit until one is removed', async () => {
    const id = await api.create();
    const first = (await api.upload(id, 'photo_front')).body.data.id;
    const second = (await api.upload(id, 'photo_front')).body.data.id;
    await api.attach(id, { photo_front: [first, second] });
    const full = await api.upload(id, 'photo_front');
    expect(full.status).toBe(409);
    expect(full.body.code).toBe('ASSESSMENT_EVIDENCE_LIMIT');

    const removed = await api.client.delete(`${root}/${id}/evidence/${first}`);
    expect(removed.status).toBe(200);
    expect(removed.body.data).toEqual({ id: first, fieldId: 'photo_front' });
    expect(api.media.remove).toHaveBeenCalledWith(expect.objectContaining({ publicId: `p/${first}` }));
    const saved = (await api.client.get(`${root}/${id}`)).body.data;
    expect(saved.answers.photo_front).toEqual([second]);
    expect(saved.evidence.map(photo => photo.id)).toEqual([second]);
    expect((await api.upload(id, 'photo_front')).status).toBe(201);
  });

  test('removes a photo that was uploaded but never attached to an answer', async () => {
    const id = await api.create();
    const photo = (await api.upload(id, 'photo_tires')).body.data.id;
    expect((await api.client.delete(`${root}/${id}/evidence/${photo}`)).status).toBe(200);
    expect(api.assessments.records.get(id)).toMatchObject({ answers, evidence: [] });
  });

  test('keeps photos of a submitted assessment, another customer and an unknown id', async () => {
    const id = await api.create();
    const photos = await uploadAll(id);
    const path = `${root}/${id}/evidence/${photos.photo_front[0]}`;
    expect((await api.client.delete(path).set('x-customer', 'customer-2')).status).toBe(404);
    expect((await api.client.delete(`${root}/${id}/evidence/unknown`)).status).toBe(404);
    await api.submit(id);
    const locked = await api.client.delete(path);
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('ASSESSMENT_DRAFT_LOCKED');
    expect(api.media.remove).not.toHaveBeenCalled();
    expect(api.assessments.records.get(id).evidence).toHaveLength(10);
  });

  test('still takes the photo off the draft when the stored file cannot be deleted', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const id = await api.create();
    const photo = (await api.upload(id, 'photo_front')).body.data.id;
    api.media.remove.mockRejectedValueOnce(new Error('storage secret'));
    expect((await api.client.delete(`${root}/${id}/evidence/${photo}`)).status).toBe(200);
    expect(api.assessments.records.get(id).evidence).toEqual([]);
    expect(log.mock.calls).toEqual([[`Customer photo ${photo} was not deleted from storage.`]]);
    log.mockRestore();
  });

  test('does not delete the file when the draft changed at the same time', async () => {
    const id = await api.create();
    const photo = (await api.upload(id, 'photo_front')).body.data.id;
    const updateOne = api.assessments.updateOne;
    api.assessments.updateOne = async (filter, update) => {
      api.assessments.records.get(id).version += 1;
      return updateOne(filter, update);
    };
    const response = await api.client.delete(`${root}/${id}/evidence/${photo}`);
    expect(response.body.code).toBe('ASSESSMENT_DRAFT_CONFLICT');
    expect(api.media.remove).not.toHaveBeenCalled();
    expect(api.assessments.records.get(id).evidence).toHaveLength(1);
  });

  test('refuses a file that is not a photo and keeps the photos already sent', async () => {
    const id = await api.create();
    await api.upload(id, 'photo_front');
    const pdf = await api.client.post(`${root}/${id}/evidence`).field('fieldId', 'photo_front')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'car.pdf', contentType: 'application/pdf' });
    expect(pdf.status).toBe(422);
    const large = await api.client.post(`${root}/${id}/evidence`).field('fieldId', 'photo_front')
      .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), { filename: 'car.png', contentType: 'image/png' });
    expect(large.status).toBe(422);
    expect(api.assessments.records.get(id).evidence).toHaveLength(1);
  });
});
