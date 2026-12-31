import { describe, expect, jest, test } from '@jest/globals';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { agreed, CUSTOMER, offered, sellRequestApi, STAFF } from './helpers/sellRequestApi.js';

const post = (api, user, id, path, body) => api.as(user).post(`${user === 'customer' ? CUSTOMER : STAFF}/${id}/${path}`, body);

describe('the customer answers', () => {
  test.each([['SELL', 'SALE_AGREED'], ['CONSIGN', 'CONSIGNMENT_REQUESTED'], ['DECLINE', 'RETURNED']])('%s gives %s', async (choice, status) => {
    const api = sellRequestApi();
    const { body } = await post(api, 'customer', await offered(api), 'decision', { version: 7, offerVersion: 1, choice });
    expect(body.data).toMatchObject({ status, decision: { choice, offerVersion: 1, priceVnd: 425000000 } });
  });

  test('an old offer, an unknown choice and extra fields are refused', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    await post(api, 'inspector', id, 'offer', { version: 7, ...finishedInspection, priceVnd: 400000000 });
    const answer = { version: 8, offerVersion: 1, choice: 'SELL' };
    expect((await post(api, 'customer', id, 'decision', answer)).body).toMatchObject({ code: 'OFFER_VERSION_CHANGED' });
    for (const change of [{ choice: 'LATER' }, { priceVnd: 1 }]) {
      expect((await post(api, 'customer', id, 'decision', { ...answer, offerVersion: 2, ...change })).status).toBe(422);
    }
    expect((await api.repository.findById(id)).status).toBe('OFFERED');
  });
});

describe('the Manager decides', () => {
  test('from sending, through a refusal, to approval, and the customer sees only the outcome', async () => {
    const notify = jest.fn();
    const api = sellRequestApi({ notify });
    const id = await agreed(api);
    await post(api, 'inspector', id, 'purchase-review', { version: 8 });
    expect((await api.as('manager').get(`${STAFF}/${id}`)).body.data).toMatchObject({
      status: 'PURCHASE_REVIEW', suggestion: { range: { minVnd: 400000001 } }, quotes: [{ version: 1 }], offers: [{ priceVnd: 425000000 }],
      decision: { choice: 'SELL', at: expect.any(String) }, purchase: { status: 'PENDING' },
    });
    expect((await post(api, 'manager', id, 'purchase-rejection', { version: 9 })).body.code).toBe('REASON_REQUIRED');
    await post(api, 'manager', id, 'purchase-rejection', { version: 9, reason: 'Giá quá cao so với kho' });
    const customerView = (await api.as('customer').get(`${CUSTOMER}/${id}`)).text;
    expect(customerView).toContain('SALE_AGREED');
    expect(customerView).not.toMatch(/Giá quá cao|REJECT|Quản lý|Kiểm định Một|purchase"/);
    await post(api, 'inspector', id, 'purchase-review', { version: 10 });
    expect((await post(api, 'manager', id, 'purchase-approval', { version: 11 })).body.data).toMatchObject({
      status: 'PURCHASE_APPROVED', purchase: { priceVnd: 425000000, decidedBy: { name: 'Quản lý' } },
    });
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['CLAIMED', 'QUOTED', 'OFFERED', 'PURCHASE_APPROVED']);
  });

  test('not on an offer they made themselves', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    await post(api, 'manager', id, 'offer', { version: 7, ...finishedInspection });
    await post(api, 'customer', id, 'decision', { version: 8, offerVersion: 2, choice: 'SELL' });
    await post(api, 'manager', id, 'purchase-review', { version: 9 });
    const refused = await post(api, 'manager', id, 'purchase-approval', { version: 10 });
    expect([refused.status, refused.body.code]).toEqual([403, 'SELF_APPROVAL_NOT_ALLOWED']);
    expect((await post(api, 'otherManager', id, 'purchase-approval', { version: 10 })).status).toBe(200);
  });
});
