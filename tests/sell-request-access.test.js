import { describe, expect, test } from '@jest/globals';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { agreed, CUSTOMER, inspecting, offered, quoted, review, sellRequestApi, STAFF, uploadPhoto, users, visitAt } from './helpers/sellRequestApi.js';

const staffWrites = [
  ['post', 'claim', { version: 1 }, 1], ['put', 'review', review(2), 2], ['post', 'quote', review(2), 2],
  ['post', 'reject', { version: 2, reason: 'x' }, 2],
  ['patch', 'assignee', { version: 2, assigneeId: users.otherInspector.id }, 2],
];
/** Who may do what, from section 2 of the Spec; the inspector is the one handling the request. */
const allowed = {
  inspector: ['claim', 'review', 'quote', 'reject'], manager: ['claim', 'review', 'quote', 'reject', 'assignee'],
  otherInspector: ['claim'], sales: [], delivery: [], customer: [],
};

async function booked(api) {
  const id = await quoted(api);
  await api.as('customer').post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt });
  api.setClock(visitAt);
  return id;
}
async function inPurchaseReview(api) {
  const id = await agreed(api);
  await api.as('inspector').post(`${STAFF}/${id}/purchase-review`, { version: 8 });
  return id;
}
const phaseBWrites = [
  [booked, 'post', 'arrival', { version: 4, arrived: true }],
  [inspecting, 'put', 'inspection', { version: 5, items: [] }], [inspecting, 'post', 'offer', { version: 5, ...finishedInspection }],
  [inspecting, 'post', 'return', { version: 5, reason: 'x' }], [agreed, 'post', 'purchase-review', { version: 8 }],
  [inPurchaseReview, 'post', 'purchase-approval', { version: 9 }], [inPurchaseReview, 'post', 'purchase-rejection', { version: 9, reason: 'x' }],
];
const managerOnly = ['purchase-approval', 'purchase-rejection'];
const phaseBCases = Object.keys(allowed).flatMap(user => phaseBWrites.map(([start, method, path, body]) => [user, method, path, start, body]));
const cases = Object.keys(allowed).flatMap(user => staffWrites.map(write => [user, ...write]));

describe('staff permissions', () => {
  test.each(cases)('%s: %s %s', async (user, method, path, body, version) => {
    const api = sellRequestApi();
    const { id } = await api.submit();
    if (version === 2) await api.as('inspector').post(`${STAFF}/${id}/claim`, { version: 1 });
    const before = await api.repository.findById(id);
    const response = await api.as(user)[method](`${STAFF}/${id}/${path}`, body);
    if (allowed[user].includes(path)) {
      expect(response.status).toBe(200);
    } else {
      expect(response.status).toBe(403);
      expect(await api.repository.findById(id)).toEqual(before);
    }
  });

  test.each(phaseBCases)('%s: %s %s', async (user, method, path, start, body) => {
    const api = sellRequestApi();
    const id = await start(api);
    const before = await api.repository.findById(id);
    const response = await api.as(user)[method](`${STAFF}/${id}/${path}`, body);
    const mayDo = user === 'manager' || (user === 'inspector' && !managerOnly.includes(path));
    expect(response.status).toBe(mayDo ? 200 : 403);
    if (!mayDo) expect(await api.repository.findById(id)).toEqual(before);
  });

  test.each([['inspector', 201, 200, 200], ['manager', 201, 200, 200], ['otherInspector', 403, 200, 403], ['sales', 403, 200, 403],
    ['delivery', 403, 403, 403], ['customer', 403, 403, 403], [null, 401, 401, 401]])(
    '%s: photos of the second appraisal, add %i, read %i, remove %i', async (user, add, read, remove) => {
      const api = sellRequestApi();
      const id = await inspecting(api);
      const [photo] = (await uploadPhoto(api, 'inspector', id, 5)).body.data.inspection.photos;
      const path = `${STAFF}/${id}/inspection/photos/${photo.id}`;
      expect((await api.as(user).get(path)).status).toBe(read);
      expect((await api.as(user).delete(`${path}?version=6`)).status).toBe(remove);
      const { version } = await api.repository.findById(id);
      expect((await uploadPhoto(api, user, id, version)).status).toBe(add);
    },
  );

  test.each([['inspector', 200], ['manager', 200], ['sales', 200], ['customer', 403], [null, 401]])(
    '%s reading gets %i', async (user, status) => {
      const api = sellRequestApi();
      const { id } = await api.submit();
      for (const path of ['', `/${id}`, `/${id}/evidence/file-photo_front`]) {
        expect((await api.as(user).get(`${STAFF}${path}`)).status).toBe(status);
      }
    },
  );
});

test('delivery staff may open the list, but a request outside their work does not exist', async () => {
  const api = sellRequestApi();
  const { id } = await api.submit();
  const delivery = api.as('delivery');
  expect((await delivery.get(STAFF)).body).toMatchObject({ data: [], meta: { total: 0 } });
  expect((await delivery.get(`${STAFF}/${id}`)).body).toEqual((await delivery.get(`${STAFF}/${'0'.repeat(64)}`)).body);
  expect((await delivery.get(`${STAFF}/${id}`)).status).toBe(404);
  expect((await delivery.get(`${STAFF}/${id}/evidence/file-photo_front`)).status).toBe(403);
});

describe('customer permissions', () => {
  const calls = id => [
    ['get', `${CUSTOMER}/${id}`], ['post', `${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt }],
    ['patch', `${CUSTOMER}/${id}/visit`, { version: 3, visitAt }], ['post', `${CUSTOMER}/${id}/withdraw`, { version: 3 }],
    ['post', `${CUSTOMER}/${id}/decision`, { version: 3, offerVersion: 1, choice: 'SELL' }],
    ['get', `${CUSTOMER}/${id}/inspection/photos/photo-1`], ['get', `${CUSTOMER}/${id}/handover/photos/photo-1`],
  ];

  test('someone else’s request looks exactly like a missing one', async () => {
    const api = sellRequestApi();
    const id = await quoted(api);
    const missing = await api.as('otherCustomer').get(`${CUSTOMER}/${'0'.repeat(64)}`);
    for (const [method, path, body] of calls(id)) {
      const response = await api.as('otherCustomer')[method](path, body);
      expect(response.status).toBe(404);
      expect(response.body).toEqual(missing.body);
    }
    expect((await api.as('otherCustomer').get(`${CUSTOMER}/not-an-id`)).body).toEqual(missing.body);
    expect((await api.repository.findById(id)).version).toBe(3);
  });

  test.each([['inspector', 403], ['manager', 403], ['sales', 403], ['delivery', 403], [null, 401]])('%s gets %i', async (user, status) => {
    const api = sellRequestApi();
    const id = await quoted(api);
    for (const [method, path, body] of [...calls(id), ['get', CUSTOMER], ['post', CUSTOMER, {}]]) {
      expect((await api.as(user)[method](path, body)).status).toBe(status);
    }
  });
});
