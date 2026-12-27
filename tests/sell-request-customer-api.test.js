import { describe, expect, jest, test } from '@jest/globals';
import { CUSTOMER, quoted, review, sellRequestApi, STAFF, visitAt } from './helpers/sellRequestApi.js';

describe('customer answers a quote', () => {
  test('reads the quote, books, moves the visit and stops', async () => {
    const api = sellRequestApi();
    const id = await quoted(api);
    const customer = api.as('customer');
    const detail = (await customer.get(`${CUSTOMER}/${id}`)).body.data;
    expect(detail).toMatchObject({ status: 'QUOTED', version: 3, quote: { version: 1, note: 'Xe tốt', notice: expect.stringContaining('tham khảo') } });
    const booked = await customer.post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt });
    expect(booked.body.data).toMatchObject({ status: 'VISIT_SCHEDULED', visit: { scheduledAt: visitAt } });
    const moved = await customer.patch(`${CUSTOMER}/${id}/visit`, { version: 4, visitAt: '2026-12-30T09:00:00+07:00' });
    expect(moved.body.data.visit.scheduledAt).toBe('2026-12-30T02:00:00.000Z');
    const stopped = await customer.post(`${CUSTOMER}/${id}/withdraw`, { version: 5, reason: 'Đổi ý' });
    expect(stopped.body.data).toMatchObject({ status: 'WITHDRAWN', closedReason: 'Đổi ý' });
    expect(stopped.body.data.milestones.map(item => item.action))
      .toEqual(['SUBMIT', 'CLAIM', 'QUOTE', 'ACCEPT', 'RESCHEDULE', 'WITHDRAW']);
    const list = await customer.get(CUSTOMER);
    expect(list.body).toMatchObject({ data: [{ id, status: 'WITHDRAWN' }], meta: { page: 1, limit: 20, total: 1 } });
  });

  test('is told when the price changed meanwhile', async () => {
    const api = sellRequestApi();
    const id = await quoted(api);
    await api.as('inspector').post(`${STAFF}/${id}/quote`, review(3));
    const response = await api.as('customer').post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt });
    expect([response.status, response.body.code]).toEqual([409, 'QUOTE_VERSION_CHANGED']);
  });

  test.each([
    ['post', 'accept', { version: 3, quoteVersion: 1, visitAt: '2027-01-03T03:00:00.000Z' }, 422, 'VALIDATION_ERROR'],
    ['post', 'accept', { version: 3, quoteVersion: 1 }, 422, 'VALIDATION_ERROR'],
    ['post', 'accept', { version: 2, quoteVersion: 1, visitAt }, 409, 'SELL_REQUEST_STATE_CONFLICT'],
    ['patch', 'visit', { version: 3, visitAt }, 409, 'SELL_REQUEST_STATE_CONFLICT'],
    ['post', 'withdraw', { version: '3' }, 422, 'VALIDATION_ERROR'],
  ])('%s %s with %j is refused', async (method, path, body, status, code) => {
    const api = sellRequestApi();
    const id = await quoted(api);
    const response = await api.as('customer')[method](`${CUSTOMER}/${id}/${path}`, body);
    expect([response.status, response.body.code]).toEqual([status, code]);
    expect((await api.repository.findById(id)).version).toBe(3);
  });

  test('pages are limited to 50 requests', async () => {
    const { as } = sellRequestApi();
    expect((await as('customer').get(`${CUSTOMER}?limit=51`)).status).toBe(422);
    expect((await as('customer').get(`${CUSTOMER}?limit=50&page=2`)).body.meta).toMatchObject({ page: 2, limit: 50, total: 0 });
  });

  test('a database failure returns 503 and logs no data', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { as, requests } = sellRequestApi();
    requests.findOne = async () => { throw new Error('phone 0900000001'); };
    const response = await as('customer').get(`${CUSTOMER}/${'0'.repeat(64)}`);
    expect([response.status, response.body.code]).toEqual([503, 'SELL_REQUEST_UNAVAILABLE']);
    expect(response.text + log.mock.calls.join()).not.toContain('0900000001');
    log.mockRestore();
  });
});
