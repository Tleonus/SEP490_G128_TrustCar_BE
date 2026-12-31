/**
 * @file purchase-notify.test.js
 * @description E-mails and the bell of a purchase request.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (REQ-009, REQ-010, REQ-017, NFR-002, NFR-005)
 */

import { jest } from '@jest/globals';
import { buildPurchaseMail, notifyPurchase, setPurchaseMailPorts, settlePurchaseMail } from '../src/helpers/purchase_requests/purchaseMail.js';
import { createNotificationActions } from '../src/helpers/sell_requests/usecases/notificationActions.js';

const record = {
  id: 'p1', code: 'MX-ABCDEFGH', ownerId: 'c1', car: { title: 'Mazda <CX-5>', vehicleCode: 'TC-1' }, scheduledAt: '2027-01-05T03:00:00Z',
  contactPhone: '0900000001', desiredPriceVnd: 680000000, handler: { id: 's1', name: 'Bán hàng' }, history: [],
};

describe('e-mail', () => {
  let sent;
  beforeEach(() => {
    sent = [];
    setPurchaseMailPorts({
      send: async mail => { sent.push(mail); }, customerContact: async () => ({ email: 'an@example.com', fullName: 'An' }), staffContact: async () => ({ email: 'sales@example.com' }),
    });
  });
  afterAll(() => setPurchaseMailPorts(null));
  const notify = async event => { notifyPurchase({ record, event }); await settlePurchaseMail(); };

  it('a paid deposit tells the customer and the person in charge', async () => {
    await notify('DEPOSIT_PAID');
    expect(sent.map(({ to }) => to)).toEqual(['an@example.com', 'sales@example.com']);
    expect(sent[1].text).toContain('/admin/don-mua/p1');
  });

  it('carries no phone number or wished price, and escapes the car', () => {
    const mail = buildPurchaseMail(['Tiêu đề', 'Nội dung'], record, '/don-mua');
    expect(JSON.stringify(mail)).not.toMatch(/0900000001|680000000/);
    expect(mail.html).not.toContain('<CX-5>');
  });

  it('a mail server that fails changes nothing and does not log the address (NFR-005)', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    setPurchaseMailPorts({ send: async () => { throw new Error('an@example.com refused'); }, customerContact: async () => ({ email: 'an@example.com' }) });
    await notify('CONFIRM');
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.join()).not.toContain('an@example.com');
    log.mockRestore();
  });

  it('says nothing about steps that need no news', async () => {
    await notify('REASSIGN');
    expect(sent).toEqual([]);
  });
});

describe('the bell', () => {
  const step = (action, at, actorRole = 'MANAGER') => ({ action, at, actorRole });
  const sale = { id: 's', code: 'YC-1', history: [step('QUOTE', '2026-12-30T01:00:00Z')] };
  const purchase = { id: 'p', code: 'MX-1', history: [
    step('SUBMIT', '2026-12-30T00:00:00Z', 'CUSTOMER'), step('CONFIRM', '2026-12-30T02:00:00Z'), step('CANCEL', '2026-12-30T03:00:00Z', 'CUSTOMER'),
  ] };
  const repository = records => ({ listLatestByOwner: async () => records, markNotificationsRead: jest.fn(async () => {}) });
  const actor = { customerId: 'c1' };
  const now = () => Date.parse('2027-01-01T00:00:00Z');

  it('lists both kinds, newest first, without what the customer did', async () => {
    const actions = createNotificationActions({ sellRequests: repository([sale]), purchaseRequests: () => repository([purchase]), now });
    const { items, unreadCount } = await actions.notifications(actor);
    expect(items.map(({ kind, event, requestId }) => [kind, event, requestId])).toEqual([['PURCHASE', 'CONFIRM', 'p'], ['SELL', 'QUOTE', 's']]);
    expect(unreadCount).toBe(2);
  });

  it('marks both kinds as read', async () => {
    const [sales, purchases] = [repository([sale]), repository([purchase])];
    await createNotificationActions({ sellRequests: sales, purchaseRequests: () => purchases, now }).readNotifications(actor, { until: '2026-12-31T00:00:00Z' });
    expect(sales.markNotificationsRead).toHaveBeenCalledWith('c1', '2026-12-31T00:00:00.000Z');
    expect(purchases.markNotificationsRead).toHaveBeenCalledWith('c1', '2026-12-31T00:00:00.000Z');
  });

  it('still shows requests to sell when purchases cannot be read', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { listLatestByOwner: async () => { throw new Error('down'); } };
    const { items } = await createNotificationActions({ sellRequests: repository([sale]), purchaseRequests: () => broken, now }).notifications(actor);
    expect(items).toHaveLength(1);
    log.mockRestore();
  });
});
