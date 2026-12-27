import { describe, expect, test } from '@jest/globals';
import { publicEstimate, withoutPrice } from '../src/helpers/customer_cpo/usecases/valuationResultView.js';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { CUSTOMER, inspecting, sellRequestApi, STAFF, review } from './helpers/sellRequestApi.js';

describe('the customer never sees the system price', () => {
  test('an estimate is reduced to its status and time', () => {
    const estimate = publicEstimate({ factors: [], pricing: {
      range: { minVnd: 1, maxVnd: 2 }, method: 'M', asOf: 5, policyVersion: 'p', sources: [{ source: 's', kind: 'k', observedAt: 1 }],
    } });
    expect(withoutPrice(estimate)).toEqual({ status: 'ESTIMATED', asOf: 5 });
  });

  test.each([
    { status: 'NOT_ESTIMATED' }, { status: 'UNAVAILABLE', reason: 'X' }, { status: 'BLOCKED', reason: 'Y', missingFieldIds: ['make'] },
  ])('%j is passed on', result => {
    expect(withoutPrice(result)).toEqual(result);
  });

  test('no customer response contains the suggestion in any state of the request', async () => {
    const { as, submit } = sellRequestApi();
    const submitted = await submit();
    const inspector = as('inspector');
    const steps = [
      () => inspector.post(`${STAFF}/${submitted.id}/claim`, { version: 1 }),
      () => inspector.put(`${STAFF}/${submitted.id}/review`, { ...review(2), range: { minVnd: 400000001, maxVnd: 450000001 } }),
      () => inspector.post(`${STAFF}/${submitted.id}/quote`, review(3)),
      () => as('customer').post(`${CUSTOMER}/${submitted.id}/withdraw`, { version: 4 }),
    ];
    const seen = [JSON.stringify(submitted)];
    for (const step of steps) {
      expect((await step()).status).toBe(200);
      seen.push((await as('customer').get(`${CUSTOMER}/${submitted.id}`)).text, (await as('customer').get(CUSTOMER)).text);
    }
    expect(seen.join()).not.toMatch(/400000001|450000001|secret-policy|suggestion|valuationSnapshot|policyVersion/);
  });

  test('nor drafts, staff names or the Manager’s reason in the second appraisal', async () => {
    const api = sellRequestApi();
    const id = await inspecting(api);
    const seen = [];
    const steps = [
      ['put', 'inspector', 'inspection', { priceVnd: 399999999, note: 'ghi chú nháp', conclusion: 'PASS', items: [] }],
      ['post', 'inspector', 'offer', finishedInspection], ['post', 'customer', 'decision', { offerVersion: 1, choice: 'SELL' }],
      ['post', 'inspector', 'purchase-review', {}], ['post', 'manager', 'purchase-rejection', { reason: 'lý do nội bộ' }],
      ['post', 'inspector', 'purchase-review', {}], ['post', 'manager', 'purchase-approval', {}],
    ];
    for (const [index, [method, user, path, body]] of steps.entries()) {
      const base = user === 'customer' ? CUSTOMER : STAFF;
      expect((await api.as(user)[method](`${base}/${id}/${path}`, { version: 5 + index, ...body })).status).toBe(200);
      seen.push((await api.as('customer').get(`${CUSTOMER}/${id}`)).text, (await api.as('customer').get(CUSTOMER)).text);
    }
    expect(seen.join()).toContain('425000000');
    expect(seen.join()).not.toMatch(/399999999|ghi chú nháp|lý do nội bộ|Kiểm định Một|Quản lý|400000001|publicId|private\/|SEND_PURCHASE|REJECT_PURCHASE/);
  });
});
