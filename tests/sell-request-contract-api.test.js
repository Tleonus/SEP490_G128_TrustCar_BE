import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { contractTerms, showroom } from './helpers/contractRecords.js';
import {
  consigned, contractApproved, contractPaid, contractSigned, CUSTOMER, inContractReview, payment, sellRequestApi, STAFF, uploadPage, users,
} from './helpers/sellRequestApi.js';

const steps = [
  [consigned, 'post', 'contract/claim', { version: 8 }],
  [inContractReview, 'patch', 'contract/assignee', { version: 10, assigneeId: users.otherSales.id }],
  [inContractReview, 'post', 'contract/approval', { version: 10 }], [inContractReview, 'post', 'contract/rejection', { version: 10, reason: 'x' }],
  [contractApproved, 'post', 'contract/reopen', { version: 12, reason: 'x' }], [contractApproved, 'post', 'contract/stop', { version: 12, reason: 'x' }],
  [contractApproved, 'post', 'contract/signature', { version: 12, contractVersion: 1, signedOn: '2026-12-29' }],
  [contractSigned, 'post', 'payment', { version: 13, ...payment }], [contractPaid, 'post', 'payment/void', { version: 14, reason: 'x' }],
];
const managerOnly = ['contract/assignee', 'contract/approval', 'contract/rejection', 'payment/void'];
const mayDo = (user, path) => user === 'manager' || (user === 'sales' && !managerOnly.includes(path))
  || (user === 'otherSales' && path === 'contract/claim');
const people = ['sales', 'otherSales', 'manager', 'inspector', 'delivery', 'customer'];
const cases = people.flatMap(user => steps.map(([start, method, path, body]) => [user, method, path, start, body]));

afterEach(() => jest.restoreAllMocks());

describe('contract permissions', () => {
  test.each(cases)('%s: %s %s', async (user, method, path, start, body) => {
    const api = sellRequestApi();
    const id = await start(api);
    const before = await api.repository.findById(id);
    const response = await api.as(user)[method](`${STAFF}/${id}/${path}`, body);
    expect(response.status).toBe(mayDo(user, path) ? 200 : 403);
    if (response.status !== 200) expect(await api.repository.findById(id)).toEqual(before);
  });

  test.each([['sales', 200, 201], ['manager', 200, 201], ['otherSales', 403, 403], ['inspector', 403, 403], ['delivery', 403, 403],
    ['customer', 403, 403], [null, 401, 401]])('%s: scans and the print data, read %i, add %i', async (user, read, add) => {
    const api = sellRequestApi();
    const id = await contractApproved(api);
    const [page] = (await api.repository.findById(id)).contract.pages;
    const path = `${STAFF}/${id}/contract`;
    expect((await api.as(user).get(`${path}/print`)).status).toBe(read);
    expect((await api.as(user).get(`${path}/pages/${page.id}`)).status).toBe(read);
    expect((await uploadPage(api, user, id, 12)).status).toBe(add);
    const { version } = await api.repository.findById(id);
    expect((await api.as(user).delete(`${path}/pages/${page.id}?version=${version}`)).status).toBe(read);
  });

  test('nobody signed in, nothing works', async () => {
    const api = sellRequestApi();
    const id = await consigned(api);
    for (const [, method, path, body] of steps) expect((await api.as(null)[method](`${STAFF}/${id}/${path}`, body)).status).toBe(401);
  });
});

describe('contract answers', () => {
  test('a wrong field is named, an unknown body field is refused', async () => {
    const api = sellRequestApi();
    const id = await consigned(api);
    const sales = api.as('sales');
    await sales.post(`${STAFF}/${id}/contract/claim`, { version: 8 });
    const refused = await sales.post(`${STAFF}/${id}/contract/submit`, { version: 9, terms: { ...contractTerms, plate: null, citizenId: '1' } });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'VALIDATION_ERROR', errors: ['citizenId', 'plate'] });
    expect((await sales.put(`${STAFF}/${id}/contract`, { version: 9, terms: {}, status: 'CONTRACT_APPROVED' })).status).toBe(422);
    expect((await sales.put(`${STAFF}/${id}/contract`, { version: 9, terms: { color: 'Đỏ' } })).body.data.contract.draft.color).toBe('Đỏ');
  });

  test('the print data holds the approved terms and no id number', async () => {
    const api = sellRequestApi();
    const id = await contractApproved(api);
    const { body } = await api.as('sales').get(`${STAFF}/${id}/contract/print`);
    expect(body.data).toEqual({ code: expect.stringMatching(/^SR-/), version: 1, terms: contractTerms, showroom, approvedAt: expect.any(String) });
  });

  test('signing needs a scan, paying needs the exact amount', async () => {
    const api = sellRequestApi();
    const id = await inContractReview(api);
    await api.as('manager').post(`${STAFF}/${id}/contract/approval`, { version: 10 });
    const sign = version => api.as('sales').post(`${STAFF}/${id}/contract/signature`, { version, contractVersion: 1, signedOn: '2026-12-29' });
    expect((await sign(11)).body.code).toBe('CONTRACT_PAGES_REQUIRED');
    expect((await api.as('sales').post(`${STAFF}/${id}/contract/pages`).field('version', '11')).status).toBe(422);
    await uploadPage(api, 'sales', id, 11);
    expect((await sign(12)).body.data.status).toBe('CONTRACT_SIGNED');
    const refused = await api.as('sales').post(`${STAFF}/${id}/payment`, { version: 13, ...payment, amountVnd: 5000000 });
    expect([refused.status, refused.body.code]).toEqual([422, 'PAYMENT_AMOUNT_MISMATCH']);
  });

  test('the list filter returns the contracts I handle', async () => {
    const api = sellRequestApi();
    const id = await inContractReview(api);
    expect((await api.as('sales').get(`${STAFF}?contractMine=true`)).body.data.map(item => item.id)).toEqual([id]);
    expect((await api.as('otherSales').get(`${STAFF}?contractMine=true`)).body.data).toEqual([]);
    expect((await api.as('sales').get(`${STAFF}?status=CONTRACT_REVIEW`)).body.data).toHaveLength(1);
  });
});

describe('the customer', () => {
  const view = async (api, id) => (await api.as('customer').get(`${CUSTOMER}/${id}`)).body.data;

  test('sees nothing of the contract before approval, then the terms, then the money', async () => {
    const api = sellRequestApi();
    const id = await inContractReview(api);
    await api.as('manager').post(`${STAFF}/${id}/contract/rejection`, { version: 10, reason: 'lý do nội bộ' });
    const before = await view(api, id);
    expect(before).toMatchObject({ status: 'CONSIGNMENT_REQUESTED', contract: null });
    expect(JSON.stringify(before)).not.toMatch(/lý do nội bộ|Bán hàng|Quản lý|15000000|_CONTRACT/);

    const paidApi = sellRequestApi();
    const paidId = await contractPaid(paidApi);
    const after = await view(paidApi, paidId);
    expect(after).toMatchObject({
      status: 'AWAITING_HANDOVER',
      contract: { version: 1, terms: contractTerms, signedOn: '2026-12-29', payment: { amountVnd: 7000000, method: 'TRANSFER', receivedOn: '2026-12-29' } },
    });
    expect(after.milestones.map(({ action }) => action).slice(-3)).toEqual(['APPROVE_CONTRACT', 'SIGN_CONTRACT', 'RECORD_PAYMENT']);
    expect(JSON.stringify(after)).not.toMatch(/FT-BIMAT|Bán hàng|Quản lý|publicId|pages/);
    const [page] = (await paidApi.repository.findById(paidId)).contract.pages;
    expect((await paidApi.as('customer').get(`${CUSTOMER}/${paidId}/inspection/photos/${page.id}`)).status).toBe(404);
  });

  test('a voided entry disappears from their page', async () => {
    const api = sellRequestApi();
    const id = await contractPaid(api);
    await api.as('manager').post(`${STAFF}/${id}/payment/void`, { version: 14, reason: 'Ghi nhầm' });
    expect(await view(api, id)).toMatchObject({ status: 'CONTRACT_SIGNED', contract: { payment: null } });
  });

  test.each([[consigned, 8], [inContractReview, 10], [contractApproved, 12]])('may stop before signing (%p)', async (start, version) => {
    const api = sellRequestApi();
    const id = await start(api);
    expect((await api.as('customer').post(`${CUSTOMER}/${id}/withdraw`, { version })).body.data).toMatchObject({ status: 'WITHDRAWN' });
  });

  test.each([[contractSigned, 13], [contractPaid, 14]])('may not stop after signing (%p)', async (start, version) => {
    const api = sellRequestApi();
    const id = await start(api);
    const response = await api.as('customer').post(`${CUSTOMER}/${id}/withdraw`, { version });
    expect([response.status, response.body.code]).toEqual([409, 'CONTRACT_ALREADY_SIGNED']);
  });
});

test('nothing personal is logged, and e-mails go out at the three moments', async () => {
  const logs = [];
  for (const level of ['log', 'warn', 'error']) jest.spyOn(console, level).mockImplementation((...args) => logs.push(args.join(' ')));
  const notify = jest.fn();
  const api = sellRequestApi({ notify });
  const id = await contractPaid(api);
  await api.as('manager').post(`${STAFF}/${id}/payment/void`, { version: 14, reason: 'Ghi nhầm' });
  await api.as('sales').post(`${STAFF}/${id}/contract/submit`, { version: 15, terms: { plate: 'x'.repeat(99) } });
  expect(notify.mock.calls.map(([job]) => job.event).slice(-3)).toEqual(['CONTRACT_APPROVED', 'PAYMENT_RECORDED', 'PAYMENT_VOIDED']);
  expect(logs.join()).not.toMatch(/30A-000|TESTVIN|TESTENGINE|FT-BIMAT|0900000001/);
});
