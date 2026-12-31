import { describe, expect, jest, test } from '@jest/globals';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { agreed, CUSTOMER, offered, sellRequestApi, STAFF } from './helpers/sellRequestApi.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const slips = id => `${STAFF}/${id}/decision/slips`;
const addSlip = (api, user, id, version) => api.as(user).post(slips(id)).field('version', String(version))
  .attach('file', png, { filename: 'phieu.png', contentType: 'image/png' });
const record = (api, user, id, version, change) => (
  api.as(user).post(`${STAFF}/${id}/decision`, { version, offerVersion: 1, choice: 'SELL', ...change })
);
const cancel = (api, user, id, version, reason = 'Ghi nhầm lựa chọn') => api.as(user).post(`${STAFF}/${id}/decision/cancel`, { version, reason });
const answerOnWeb = (api, id, version, choice = 'SELL') => (
  api.as('customer').post(`${CUSTOMER}/${id}/decision`, { version, offerVersion: 1, choice })
);
/** One slip and the recorded choice; the request is at version 9. */
async function recorded(api, choice = 'SELL', user = 'inspector') {
  const id = await offered(api);
  const slip = (await addSlip(api, user, id, 7)).body.data.slips[0];
  expect((await record(api, user, id, 8, { choice })).status).toBe(200);
  return { id, slip };
}
const codes = ({ status, body }) => [status, body.code];

describe('recording the answer at the showroom', () => {
  test.each([['SELL', 'SALE_AGREED'], ['CONSIGN', 'CONSIGNMENT_REQUESTED'], ['DECLINE', 'RETURNED']])('%s gives %s and tells the customer once', async (choice, status) => {
    const notify = jest.fn();
    const api = sellRequestApi({ notify });
    const { id, slip } = await recorded(api, choice);
    const staff = (await api.as('manager').get(`${STAFF}/${id}`)).body.data;
    expect(staff).toMatchObject({ status, decision: { choice, channel: 'SHOWROOM', slipIds: [slip.id], recordedBy: { name: 'Kiểm định Một' } } });
    expect(staff.history.at(-1)).toMatchObject({ actorRole: 'INSPECTOR_STAFF', detail: { channel: 'SHOWROOM', slipIds: [slip.id] } });
    expect(notify.mock.calls.slice(3).map(([job]) => job.event)).toEqual(['DECISION_RECORDED']);
    const own = await api.as('customer').get(`${CUSTOMER}/${id}`);
    expect(own.body.data).toMatchObject({ status, decision: { choice, channel: 'SHOWROOM', slipIds: [slip.id] } });
    expect(own.text).not.toMatch(/Kiểm định Một|recordedBy|publicId/);
    expect((await api.as('customer').get(`${CUSTOMER}/notifications`)).body.data.items).toHaveLength(4);
    expect((await api.as('customer').get(`${CUSTOMER}/${id}/decision/slips/${slip.id}`)).status).toBe(200);
    expect((await api.as('otherCustomer').get(`${CUSTOMER}/${id}/decision/slips/${slip.id}`)).status).toBe(404);
  });

  test('needs a slip for the current price', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    expect(codes(await record(api, 'inspector', id, 7))).toEqual([422, 'DECISION_SLIP_REQUIRED']);
    await addSlip(api, 'inspector', id, 7);
    await api.as('inspector').post(`${STAFF}/${id}/offer`, { version: 8, ...finishedInspection, priceVnd: 410000000 });
    expect(codes(await record(api, 'inspector', id, 9))).toEqual([409, 'OFFER_VERSION_CHANGED']);
    expect(codes(await record(api, 'inspector', id, 9, { offerVersion: 2 }))).toEqual([422, 'DECISION_SLIP_REQUIRED']);
    expect((await api.repository.findById(id)).status).toBe('OFFERED');
  });

  test('up to three slips, which only the handler and Managers touch', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    for (const user of ['otherInspector', 'sales', 'delivery', 'customer']) expect((await addSlip(api, user, id, 7)).status).toBe(403);
    for (const version of [7, 8, 9]) expect((await addSlip(api, 'inspector', id, version)).status).toBe(201);
    expect((await addSlip(api, 'inspector', id, 10)).status).toBe(422);
    const [{ id: slipId }] = (await api.as('manager').get(`${STAFF}/${id}`)).body.data.slips;
    expect((await api.as('manager').get(`${slips(id)}/${slipId}`)).status).toBe(200);
    for (const user of ['otherInspector', 'sales']) expect((await api.as(user).get(`${slips(id)}/${slipId}`)).status).toBe(403);
    // Not the customer's to see until it stands for their answer.
    expect((await api.as('customer').get(`${CUSTOMER}/${id}/decision/slips/${slipId}`)).status).toBe(404);
    expect((await api.as('inspector').delete(`${slips(id)}/${slipId}`, { version: 10 })).body.data.slips).toHaveLength(2);
    expect(api.files.has(slipId)).toBe(false);
    for (const user of ['otherInspector', 'sales']) expect((await record(api, user, id, 11)).status).toBe(403);
  });

  test('a slip sent while the customer answered online is not kept', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    await answerOnWeb(api, id, 7);
    const stored = api.files.size;
    expect((await addSlip(api, 'inspector', id, 7)).status).toBe(409);
    expect(api.files.size).toBe(stored);
  });

  test('two answers at the same moment leave exactly one', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    await addSlip(api, 'inspector', id, 7);
    const answers = await Promise.all([record(api, 'inspector', id, 8, { choice: 'CONSIGN' }), answerOnWeb(api, id, 8)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { history } = await api.repository.findById(id);
    expect(history.filter(({ action }) => ['SELL', 'CONSIGN'].includes(action))).toHaveLength(1);
  });
});

describe('the Manager and a recorded answer', () => {
  test('whoever recorded it cannot approve the purchase', async () => {
    const api = sellRequestApi();
    const { id } = await recorded(api, 'SELL', 'manager');
    await api.as('inspector').post(`${STAFF}/${id}/purchase-review`, { version: 9 });
    const approve = user => api.as(user).post(`${STAFF}/${id}/purchase-approval`, { version: 10 });
    expect(codes(await approve('manager'))).toEqual([403, 'SELF_APPROVAL_NOT_ALLOWED']);
    expect((await approve('otherManager')).status).toBe(200);
  });

  test.each(['SELL', 'CONSIGN', 'DECLINE'])('cancels %s with a reason, and a new slip is needed', async choice => {
    const notify = jest.fn();
    const api = sellRequestApi({ notify });
    const { id, slip } = await recorded(api, choice);
    expect((await cancel(api, 'inspector', id, 9)).status).toBe(403);
    expect(codes(await cancel(api, 'manager', id, 9, ' '))).toEqual([422, 'REASON_REQUIRED']);
    expect((await cancel(api, 'manager', id, 9)).body.data).toMatchObject({ status: 'OFFERED', decision: null, slips: [], closedReason: null });
    expect(notify.mock.lastCall[0].event).toBe('DECISION_CANCELLED');
    expect((await api.as('customer').get(`${CUSTOMER}/${id}/decision/slips/${slip.id}`)).status).toBe(404);
    expect((await api.as('manager').get(`${slips(id)}/${slip.id}`)).status).toBe(200);
    expect(codes(await record(api, 'inspector', id, 10))).toEqual([422, 'DECISION_SLIP_REQUIRED']);
    expect((await answerOnWeb(api, id, 10)).status).toBe(200);
  });

  test('not an answer given online, nor one with a contract or a purchase under review', async () => {
    const online = sellRequestApi();
    expect((await cancel(online, 'manager', await agreed(online), 8)).status).toBe(409);
    const consign = sellRequestApi();
    const { id } = await recorded(consign, 'CONSIGN');
    await consign.as('sales').post(`${STAFF}/${id}/contract/claim`, { version: 9 });
    expect((await cancel(consign, 'manager', id, 10)).status).toBe(409);
    const sale = sellRequestApi();
    const sold = await recorded(sale);
    await sale.as('inspector').post(`${STAFF}/${sold.id}/purchase-review`, { version: 9 });
    expect((await cancel(sale, 'manager', sold.id, 10)).status).toBe(409);
    // Sent back by the Manager, then given back by staff: that end is not the customer's answer.
    await sale.as('manager').post(`${STAFF}/${sold.id}/purchase-rejection`, { version: 10, reason: 'Giá cao' });
    await sale.as('inspector').post(`${STAFF}/${sold.id}/return`, { version: 11, reason: 'Trả xe' });
    expect((await cancel(sale, 'manager', sold.id, 12)).status).toBe(409);
  });

  test('not when the car was sent in again', async () => {
    const api = sellRequestApi();
    const { id } = await recorded(api, 'DECLINE');
    await api.submit('ref-2');
    expect(codes(await cancel(api, 'manager', id, 9))).toEqual([409, 'SELL_REQUEST_ALREADY_OPEN']);
    const requests = { findOneAndUpdate: async () => { throw Object.assign(new Error('Duplicate key'), { code: 11000 }); } };
    await expect(createSellRequestRepository({ requests }).updateIfCurrent({ id, status: 'RETURNED', version: 9 }, { history: null, at: 'x', set: { status: 'OFFERED' } }))
      .rejects.toMatchObject({ code: 'SELL_REQUEST_ALREADY_OPEN' });
  });
});

describe('how long the price holds', () => {
  const view = async (api, id) => (await api.as('customer').get(`${CUSTOMER}/${id}`)).body.data.offer;
  const lastMoment = '2027-01-05T16:59:59.999Z'; // the end of 5 January in Vietnam

  test('the seventh day still sells; afterwards only a new price does', async () => {
    const api = sellRequestApi();
    const id = await offered(api);
    await addSlip(api, 'inspector', id, 7);
    api.setClock(lastMoment);
    expect(await view(api, id)).toMatchObject({ validUntil: lastMoment, expired: false });
    api.setClock('2027-01-05T17:00:00.000Z');
    expect(await view(api, id)).toMatchObject({ expired: true });
    expect(codes(await answerOnWeb(api, id, 8))).toEqual([409, 'OFFER_EXPIRED']);
    expect(codes(await record(api, 'inspector', id, 8))).toEqual([409, 'OFFER_EXPIRED']);
    await api.as('inspector').post(`${STAFF}/${id}/offer`, { version: 8, ...finishedInspection });
    expect(await view(api, id)).toMatchObject({ version: 2, validUntil: '2027-01-13T16:59:59.999Z', expired: false });
  });

  test.each(['CONSIGN', 'DECLINE'])('%s stays possible', async choice => {
    const api = sellRequestApi();
    const id = await offered(api);
    api.setClock('2027-02-01T03:00:00.000Z');
    expect((await answerOnWeb(api, id, 7, choice)).status).toBe(200);
  });

  test('an agreed sale and an offer from before this rule never expire', async () => {
    const api = sellRequestApi();
    const id = await agreed(api);
    api.setClock('2027-02-01T03:00:00.000Z');
    expect(await view(api, id)).toMatchObject({ expired: false });
    const old = sellRequestApi();
    const oldId = await offered(old);
    const { offers } = await old.repository.findById(oldId);
    delete offers[0].validUntil;
    await old.repository.updateIfCurrent({ id: oldId, status: 'OFFERED', version: 7 }, { set: { offers }, history: null, at: '2026-12-29T03:00:00.000Z' });
    old.setClock('2027-02-01T03:00:00.000Z');
    expect(await view(old, oldId)).toMatchObject({ validUntil: null, expired: false });
    expect((await answerOnWeb(old, oldId, 8)).status).toBe(200);
  });
});
