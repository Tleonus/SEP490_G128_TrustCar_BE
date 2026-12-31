import { describe, expect, test } from '@jest/globals';
import { CUSTOMER, sellRequestApi, STAFF } from './helpers/sellRequestApi.js';

const body = { assessmentId: 'assessment-1', requestRef: 'ref-1', contactPhone: '0900000001', desiredPriceVnd: 500000000 };

describe('POST /customer/sell-requests', () => {
  test('creates once, replays the same reference, and refuses a second open request', async () => {
    const { as, requests } = sellRequestApi();
    const first = await as('customer').post(CUSTOMER, body);
    expect(first.status).toBe(201);
    expect(first.headers['cache-control']).toBe('private, no-store');
    expect(first.body.data).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{64}$/), code: expect.stringMatching(/^SR-/), status: 'SUBMITTED', receivedAt: expect.any(String),
    });
    expect((await as('customer').post(CUSTOMER, body)).body.data).toEqual(first.body.data);
    const changed = await as('customer').post(CUSTOMER, { ...body, contactPhone: '0900000002' });
    expect([changed.status, changed.body.code]).toEqual([409, 'SELL_REQUEST_REFERENCE_CONFLICT']);
    const second = await as('customer').post(CUSTOMER, { ...body, requestRef: 'ref-2' });
    expect([second.status, second.body.code]).toEqual([409, 'SELL_REQUEST_ALREADY_OPEN']);
    expect(requests.rows()).toHaveLength(1);
  });

  test.each([
    ['a bad phone', { contactPhone: '123' }, 422, 'VALIDATION_ERROR'],
    ['no price', { desiredPriceVnd: undefined }, 422, 'VALIDATION_ERROR'],
    ['a zero price', { desiredPriceVnd: 0 }, 422, 'VALIDATION_ERROR'],
    ['a price as text', { desiredPriceVnd: '5' }, 422, 'VALIDATION_ERROR'],
    ['an owner in the body', { ownerId: 'customer-2' }, 422, 'VALIDATION_ERROR'],
    ['a missing reference', { requestRef: undefined }, 422, 'VALIDATION_ERROR'],
    ['an assessment not submitted', { assessmentId: 'assessment-draft' }, 409, 'ASSESSMENT_NOT_SUBMITTED'],
    ['an unknown assessment', { assessmentId: 'unknown' }, 404, 'ASSESSMENT_NOT_FOUND'],
  ])('refuses %s', async (_name, change, status, code) => {
    const { as, requests } = sellRequestApi();
    const response = await as('customer').post(CUSTOMER, { ...body, ...change });
    expect([response.status, response.body.code]).toEqual([status, code]);
    expect(requests.rows()).toHaveLength(0);
  });

  test('an assessment from before the photo rule names what is missing and creates nothing', async () => {
    const { as, requests } = sellRequestApi();
    const refused = await as('customer').post(CUSTOMER, { ...body, assessmentId: 'assessment-old' });
    expect([refused.status, refused.body.code]).toEqual([422, 'ASSESSMENT_PHOTOS_REQUIRED']);
    expect(refused.body.errors).toHaveLength(10);
    expect(refused.body.errors[0]).toEqual({ field: 'photo_front', message: 'Thiếu ảnh: Đầu xe' });
    expect(requests.rows()).toHaveLength(0);
  });

  test('another customer cannot send a request for this assessment', async () => {
    const { as } = sellRequestApi();
    expect((await as('otherCustomer').post(CUSTOMER, body)).status).toBe(404);
  });

  test('limits a customer to 10 new requests in 24 hours', async () => {
    const { as, submit } = sellRequestApi();
    for (let index = 1; index <= 10; index += 1) await submit(`ref-${index}`, `assessment-${index}`);
    const response = await as('customer').post(CUSTOMER, { ...body, requestRef: 'ref-11', assessmentId: 'assessment-11' });
    expect([response.status, response.body.code]).toEqual([429, 'SELL_REQUEST_LIMIT']);
  });

  test('staff see the suggestion or its absence, the customer sees no price', async () => {
    for (const valuation of [undefined, null]) {
      const { as, submit } = sellRequestApi(valuation === null ? { valuation } : {});
      const { id } = await submit();
      const staff = await as('sales').get(`${STAFF}/${id}`);
      if (valuation === null) expect(staff.body.data.suggestion).toBeNull();
      else expect(staff.body.data.suggestion.range).toEqual({ minVnd: 400000001, maxVnd: 450000001 });
      const own = await as('customer').get(`${CUSTOMER}/${id}`);
      expect(own.body.data).toMatchObject({ quote: null, status: 'SUBMITTED' });
      expect(own.text).not.toMatch(/400000001|secret-policy/);
    }
  });
});
