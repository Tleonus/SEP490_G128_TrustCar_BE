import { describe, expect, test } from '@jest/globals';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { CUSTOMER, inspecting, offered, quoted, sellRequestApi, STAFF, uploadPhoto, visitAt } from './helpers/sellRequestApi.js';

describe('visit API', () => {
  test('staff find the day, record a missed visit, and the customer books again', async () => {
    const api = sellRequestApi();
    const id = await quoted(api);
    await api.as('customer').post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt });
    const inspector = api.as('inspector');
    expect((await inspector.get(`${STAFF}?visitDate=2026-12-29`)).body.data).toHaveLength(1);
    expect((await inspector.get(`${STAFF}?visitDate=2026-12-28`)).body.data).toHaveLength(0);
    expect((await inspector.get(`${STAFF}?visitDate=29-12-2026`)).status).toBe(422);
    for (const arrived of [true, false]) {
      expect((await inspector.post(`${STAFF}/${id}/arrival`, { version: 4, arrived })).body).toMatchObject({ code: 'VISIT_TIME_MISMATCH' });
    }
    api.setClock('2026-12-29T04:00:00.000Z');
    expect((await inspector.post(`${STAFF}/${id}/arrival`, { version: 4, arrived: false })).body.data.status).toBe('VISIT_MISSED');
    const moved = await api.as('customer').patch(`${CUSTOMER}/${id}/visit`, { version: 5, visitAt: '2026-12-30T03:00:00.000Z' });
    expect(moved.body.data).toMatchObject({ status: 'VISIT_SCHEDULED', visit: { scheduledAt: '2026-12-30T03:00:00.000Z' } });
  });

  test.each([{ version: 4 }, { version: 4, arrived: 'yes' }, { arrived: true }])('%j is refused', async body => {
    const api = sellRequestApi();
    expect((await api.as('inspector').post(`${STAFF}/${await quoted(api)}/arrival`, body)).status).toBe(422);
  });
});

describe('inspection API', () => {
  test('a draft and its photos stay with staff until the offer', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    const added = await uploadPhoto(api, 'inspector', id, 5);
    expect(added.status).toBe(201);
    const [photo] = added.body.data.inspection.photos;
    expect(photo).toEqual({ id: expect.any(String), itemId: 'BRAKE' });
    const saved = await api.as('inspector').put(`${STAFF}/${id}/inspection`, { version: 6, conclusion: 'PASS', ...finishedInspection });
    expect(saved.body.data).toMatchObject({ status: 'INSPECTING', inspection: { draft: finishedInspection } });
    const path = `/${id}/inspection/photos/${photo.id}`;
    const image = await api.as('sales').get(STAFF + path);
    expect(image.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
    expect((await api.as('customer').get(CUSTOMER + path)).status).toBe(404);
    expect((await api.as('customer').get(`${CUSTOMER}/${id}`)).body.data).toMatchObject({ offer: null, decision: null });

    await api.as('inspector').post(`${STAFF}/${id}/offer`, { version: 7, ...finishedInspection });
    expect((await api.as('customer').get(CUSTOMER + path)).status).toBe(200);
    expect((await api.as('otherCustomer').get(CUSTOMER + path)).status).toBe(404);
    const { offer } = (await api.as('customer').get(`${CUSTOMER}/${id}`)).body.data;
    expect(offer).toEqual({
      version: 1, offeredAt: visitAt, priceVnd: 425000000, averageScore: 6, mileage: 42000, note: 'Xe đúng mô tả', notice: 'Showroom chỉ mua sau khi Manager duyệt.',
      items: [{ id: 'ENGINE', label: 'Động cơ', score: 8, result: 'PASS', note: null }, { id: 'BRAKE', label: 'Phanh', score: 4, result: 'FAIL', note: 'Mòn má phanh' }],
      photos: [photo], validUntil: '2027-01-05T16:59:59.999Z', expired: false,
    });
  });

  test('a photo can be removed, and its file goes with it', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    const [photo] = (await uploadPhoto(api, 'inspector', id, 5)).body.data.inspection.photos;
    const path = `${STAFF}/${id}/inspection/photos/${photo.id}`;
    expect((await api.as('inspector').delete(path)).status).toBe(422);
    expect((await api.as('inspector').delete(`${path}?version=6`)).body.data.inspection.photos).toEqual([]);
    expect(api.files.size).toBe(0);
  });

  test('only one image of at most 5 MB is accepted', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    const tooLarge = Buffer.alloc(5 * 1024 * 1024 + 1);
    expect((await uploadPhoto(api, 'inspector', id, 5, { bytes: tooLarge })).status).toBe(422);
    expect((await uploadPhoto(api, 'inspector', id, 5, { contentType: 'application/pdf' })).status).toBe(422);
    expect((await uploadPhoto(api, 'inspector', id, 5, { itemId: 'other' })).status).toBe(422);
    const noFile = await api.as('inspector').post(`${STAFF}/${id}/inspection/photos`).field('version', '5').field('itemId', 'BRAKE');
    expect(noFile.status).toBe(422);
    expect(api.files.size).toBe(0);
    expect((await api.repository.findById(id)).version).toBe(5);
  });

  test('a car given back shows its reason to the customer', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    expect((await api.as('inspector').post(`${STAFF}/${id}/return`, { version: 5 })).body.code).toBe('REASON_REQUIRED');
    await api.as('inspector').post(`${STAFF}/${id}/return`, { version: 5, reason: 'Khung xe đã cắt nối' });
    expect((await api.as('customer').get(`${CUSTOMER}/${id}`)).body.data).toMatchObject({ status: 'RETURNED', closedReason: 'Khung xe đã cắt nối' });
  });

  test('an incomplete offer is refused', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    for (const change of [{ mileage: null }, { priceVnd: 0 }, { items: [] }]) {
      expect((await api.as('inspector').post(`${STAFF}/${id}/offer`, { version: 5, ...finishedInspection, ...change })).status).toBe(422);
    }
    expect(await offered(sellRequestApi())).toBeTruthy();
  });
});
