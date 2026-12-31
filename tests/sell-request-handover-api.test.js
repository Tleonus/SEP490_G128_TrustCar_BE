import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { requiredItems } from './helpers/handoverRecords.js';
import {
  contractApproved, contractPaid, CUSTOMER, handoverApproved, handoverClaimed, handoverReady, inHandoverReview, received, sellRequestApi, STAFF,
  uploadHandover, uploadPhoto, users,
} from './helpers/sellRequestApi.js';

const steps = [
  [contractPaid, 'post', 'claim', { version: 14 }], [handoverClaimed, 'patch', 'assignee', { version: 15, assigneeId: users.otherDelivery.id }],
  [handoverClaimed, 'put', '', { version: 15, content: received }], [handoverReady, 'get', 'print'],
  [handoverReady, 'post', 'submit', { version: 23 }], [inHandoverReview, 'post', 'approval', { version: 24 }],
  [inHandoverReview, 'post', 'rejection', { version: 24, reason: 'x' }],
];
const managerOnly = ['assignee', 'approval', 'rejection'];
const mayDo = (user, path) => user === 'manager' || (user === 'delivery' && !managerOnly.includes(path)) || (user === 'otherDelivery' && path === 'claim');
const people = ['delivery', 'otherDelivery', 'manager', 'sales', 'otherSales', 'inspector', 'customer', null];
const cases = people.flatMap(user => steps.map(([start, method, path, body]) => [user, method, path, start, body]));
const urlOf = (id, path) => `${STAFF}/${id}/handover${path && `/${path}`}`;

afterEach(() => jest.restoreAllMocks());

describe('handover permissions', () => {
  test.each(cases)('%s: %s handover/%s', async (user, method, path, start, body) => {
    const api = sellRequestApi();
    const id = await start(api);
    const before = await api.repository.findById(id);
    const response = await api.as(user)[method](urlOf(id, path), body);
    expect(response.status).toBe(mayDo(user, path) ? 200 : user ? 403 : 401);
    if (response.status !== 200) expect(await api.repository.findById(id)).toEqual(before);
  });

  test.each([['delivery', 200, 201, 200], ['otherDelivery', 200, 403, 403], ['manager', 200, 201, 200], ['sales', 200, 403, 403], ['otherSales', 403, 403, 403],
    ['inspector', 403, 403, 403], ['customer', 403, 403, 403], [null, 401, 401, 401]])('%s: files, read %i, add %i, remove %i', async (user, read, add, remove) => {
    const api = sellRequestApi();
    const id = await handoverReady(api);
    const { photos: [photo], pages: [page] } = (await api.repository.findById(id)).handover;
    for (const [path, itemId] of [[`photos/${photo.id}`, 'DAMAGE'], [`pages/${page.id}`, null]]) {
      const { version } = await api.repository.findById(id);
      expect((await api.as(user).get(urlOf(id, path))).status).toBe(read);
      expect((await uploadHandover(api, user, id, version, { itemId })).status).toBe(add);
      const { version: next } = await api.repository.findById(id);
      expect((await api.as(user).delete(`${urlOf(id, path)}?version=${next}`)).status).toBe(remove);
    }
  });
});

describe('what delivery staff may see', () => {
  const secrets = /VND|Vnd|price|payable|7000000|15000000|420000000|425000000|500000000|410000000|400000001|FT-BIMAT|payments|quotes|offer|inspection"|assessment|suggestion|extraTerms|history|publicId|private\//;

  test('the car, its owner and the record, never money or appraisals, in every state', async () => {
    for (const start of [contractPaid, handoverClaimed, handoverReady, inHandoverReview, handoverApproved]) {
      const api = sellRequestApi();
      const id = await start(api);
      const delivery = api.as('delivery');
      const [list, detail] = [await delivery.get(STAFF), await delivery.get(`${STAFF}/${id}`)];
      expect([list.body.meta.total, detail.status]).toEqual([1, 200]);
      expect(list.text + detail.text).not.toMatch(secrets);
      expect(detail.body.data).toMatchObject({ customerName: 'Khách Một', contactPhone: '0900000001', vehicle: { plate: '30A-000.01', vin: 'TESTVN00000000001' }, signedOn: '2026-12-29' });
      const { contract, inspection } = await api.repository.findById(id);
      for (const path of [`contract/pages/${contract.pages[0].id}`, 'contract/print', `inspection/photos/${inspection.photos[0].id}`, 'evidence/file-photo_front']) {
        expect((await delivery.get(`${STAFF}/${id}/${path}`)).status).toBe(403);
      }
    }
  });

  test('answers to their own actions are just as small', async () => {
    const api = sellRequestApi();
    const id = await handoverReady(api);
    const delivery = api.as('delivery');
    const answers = [
      await delivery.put(urlOf(id, ''), { version: 23, content: received }), await uploadHandover(api, 'delivery', id, 24, { itemId: 'DAMAGE' }),
      await delivery.get(urlOf(id, 'print')), await delivery.post(urlOf(id, 'submit'), { version: 25 }),
    ];
    expect(answers.map(({ status }) => status)).toEqual([200, 201, 200, 200]);
    expect(answers.map(({ text }) => text).join()).not.toMatch(secrets);
  });

  test('nothing before the money is recorded, after it is voided, or while the customer keeps the car', async () => {
    const early = sellRequestApi();
    const hidden = [[early, await contractApproved(early)]];
    const voided = sellRequestApi();
    const voidedId = await handoverClaimed(voided);
    expect((await voided.as('manager').post(`${STAFF}/${voidedId}/payment/void`, { version: 15, reason: 'x' })).status).toBe(200);
    hidden.push([voided, voidedId]);
    const kept = sellRequestApi();
    const keptId = await contractPaid(kept, { location: 'WITH_CUSTOMER', payableVnd: 15000000 });
    await kept.as('sales').post(`${STAFF}/${keptId}/payment`, { version: 13, amountVnd: 15000000, method: 'CASH', receivedOn: '2026-12-29' });
    expect((await kept.repository.findById(keptId)).status).toBe('CONSIGNMENT_ACTIVE');
    hidden.push([kept, keptId]);
    for (const [api, id] of hidden) {
      expect((await api.as('delivery').get(STAFF)).body.data).toEqual([]);
      expect((await api.as('delivery').get(`${STAFF}/${id}`)).status).toBe(404);
      expect((await api.as('delivery').post(urlOf(id, 'claim'), { version: 15 })).status).toBe(404);
    }
  });

  test('the filter lists the jobs I took', async () => {
    const api = sellRequestApi();
    const id = await handoverClaimed(api);
    expect((await api.as('delivery').get(`${STAFF}?handoverMine=true`)).body.data.map(item => item.id)).toEqual([id]);
    expect((await api.as('otherDelivery').get(`${STAFF}?handoverMine=true`)).body.data).toEqual([]);
    expect((await api.as('manager').get(`${STAFF}?status=AWAITING_HANDOVER`)).body.data[0].handoverHandler.name).toBe('Giao xe');
  });
});

describe('other staff', () => {
  test('the contract handler reads the record, another salesperson and the inspector only that it happened', async () => {
    const api = sellRequestApi();
    const id = await inHandoverReview(api, { vin: 'KHACVN00000000001', condition: 'ghi chú tình trạng' });
    await api.as('manager').post(urlOf(id, 'rejection'), { version: 24, reason: 'lý do trả lại' });
    const own = (await api.as('sales').get(`${STAFF}/${id}`)).body.data;
    expect(own.handover.versions[0]).toMatchObject({ status: 'REJECTED', reason: 'lý do trả lại' });
    expect(own.handover.comparison[1]).toEqual({ field: 'vin', contract: 'TESTVN00000000001', handover: 'KHACVN00000000001', result: 'MISMATCH' });
    for (const user of ['otherSales', 'inspector']) {
      const { body, text } = await api.as(user).get(`${STAFF}/${id}`);
      expect(body.data).toMatchObject({ handover: null, contract: null, handoverHandler: { name: 'Giao xe' } });
      expect(body.data.history.at(-1)).toMatchObject({ action: 'REJECT_HANDOVER', reason: null, detail: null });
      expect(text).not.toMatch(/lý do trả lại|KHACVN00000000001|ghi chú tình trạng/);
    }
  });

  test('refusals name what to correct', async () => {
    const api = sellRequestApi();
    const id = await handoverClaimed(api);
    const delivery = api.as('delivery');
    const saved = await delivery.put(urlOf(id, ''), { version: 15, content: { mileage: -1, price: 1 } });
    expect([saved.status, saved.body.errors]).toEqual([422, ['price', 'mileage']]);
    expect((await delivery.get(urlOf(id, 'print'))).body.errors).toContain('plate');
    await delivery.put(urlOf(id, ''), { version: 15, content: received });
    const sent = await delivery.post(urlOf(id, 'submit'), { version: 16 });
    expect(sent.body).toMatchObject({ code: 'HANDOVER_PHOTOS_REQUIRED', errors: [...requiredItems, 'SIGNED_PAGES'] });
    expect((await uploadHandover(api, 'delivery', id, 16, { itemId: 'ROOF' })).status).toBe(422);
    const other = sellRequestApi();
    const otherId = await inHandoverReview(other, { plate: '99Z-999.99' });
    const refused = await other.as('manager').post(urlOf(otherId, 'approval'), { version: 24 });
    expect([refused.status, refused.body.code, refused.body.errors]).toEqual([409, 'HANDOVER_MISMATCH', ['plate']]);
  });
});

describe('the customer', () => {
  const view = (api, id) => api.as('customer').get(`${CUSTOMER}/${id}`);

  test('sees only the state until the record is approved, then the record and the photos', async () => {
    const api = sellRequestApi();
    const id = await inHandoverReview(api, { condition: 'ghi chú tình trạng' });
    const [photo] = (await api.repository.findById(id)).handover.photos;
    const photoPath = `${CUSTOMER}/${id}/handover/photos/${photo.id}`;
    const before = await view(api, id);
    expect(before.body.data).toMatchObject({ status: 'HANDOVER_REVIEW', handover: null });
    expect(before.text).not.toMatch(/ghi chú tình trạng|Giao xe|(CLAIM|SUBMIT|SAVE)_HANDOVER/);
    expect((await api.as('customer').get(photoPath)).status).toBe(404);
    const stop = await api.as('customer').post(`${CUSTOMER}/${id}/withdraw`, { version: 24 });
    expect([stop.status, stop.body.code]).toEqual([409, 'CONTRACT_ALREADY_SIGNED']);

    await api.as('manager').post(urlOf(id, 'approval'), { version: 24 });
    const after = await view(api, id);
    expect(after.body.data).toMatchObject({ status: 'CONSIGNMENT_ACTIVE', handover: { ...received, condition: 'ghi chú tình trạng', photos: expect.anything() } });
    expect(after.body.data.handover.photos).toHaveLength(6);
    expect(after.body.data.milestones.at(-1).action).toBe('APPROVE_HANDOVER');
    expect(after.text).not.toMatch(/Giao xe|Quản lý|comparison|pages|publicId/);
    expect((await api.as('customer').get(photoPath)).status).toBe(200);
    expect((await api.as('otherCustomer').get(photoPath)).status).toBe(404);
    const { pages } = (await api.repository.findById(id)).handover.versions[0];
    expect((await api.as('customer').get(`${CUSTOMER}/${id}/handover/photos/${pages[0].id}`)).status).toBe(404);
  });
});

test('nothing personal is logged and one e-mail goes out', async () => {
  const logs = [];
  for (const level of ['log', 'warn', 'error']) jest.spyOn(console, level).mockImplementation((...args) => logs.push(args.join(' ')));
  const notify = jest.fn();
  const api = sellRequestApi({ notify });
  const id = await handoverApproved(api);
  await api.as('delivery').put(urlOf(id, ''), { version: 25, content: { vin: 'x'.repeat(99) } });
  await uploadPhoto(api, 'delivery', id, 25);
  expect(notify.mock.calls.map(([job]) => job.event).filter(event => event.includes('HANDOVER'))).toEqual(['HANDOVER_APPROVED']);
  expect(logs.join()).not.toMatch(/30A-000|TESTVIN|TESTENGINE|0900000001|Khách Một/);
});
