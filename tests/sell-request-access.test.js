import { describe, expect, test } from '@jest/globals';
import { CUSTOMER, quoted, review, sellRequestApi, STAFF, users, visitAt } from './helpers/sellRequestApi.js';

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

  test.each([['inspector', 200], ['manager', 200], ['sales', 200], ['delivery', 403], ['customer', 403], [null, 401]])(
    '%s reading gets %i', async (user, status) => {
      const api = sellRequestApi();
      const { id } = await api.submit();
      for (const path of ['', `/${id}`, `/${id}/evidence/file-photo_front`]) {
        expect((await api.as(user).get(`${STAFF}${path}`)).status).toBe(status);
      }
    },
  );
});

describe('customer permissions', () => {
  const calls = id => [
    ['get', `${CUSTOMER}/${id}`], ['post', `${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt }],
    ['patch', `${CUSTOMER}/${id}/visit`, { version: 3, visitAt }], ['post', `${CUSTOMER}/${id}/withdraw`, { version: 3 }],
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
