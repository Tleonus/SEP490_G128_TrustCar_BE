import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createSellRequestNotifier } from '../src/helpers/sell_requests/sellRequestMail.js';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection, quotedRecord, reviewedChecklist, sellRequestRecord } from './helpers/fakeSellRequests.js';

const request = { ...quotedRecord(), id: 'request-id', code: 'SR-ABCD2345' };
const contact = { email: 'khach@example.com', fullName: 'Khách Một' };
let logs;

beforeEach(() => {
  logs = [];
  for (const level of ['log', 'warn', 'error']) jest.spyOn(console, level).mockImplementation((...args) => logs.push(args.join(' ')));
});
afterEach(() => jest.restoreAllMocks());

describe('sell request e-mail', () => {
  test.each(['QUOTED', 'REJECTED', 'OFFERED', 'VISIT_MISSED', 'INSPECTION_DELAYED', 'DECISION_RECORDED', 'DECISION_CANCELLED', 'PURCHASE_APPROVED', 'CONTRACT_APPROVED',
    'PAYMENT_RECORDED', 'PAYMENT_VOIDED', 'HANDOVER_APPROVED', 'RETURNED'])('%s carries the code and link but no price, phone or reason', async event => {
    const send = jest.fn(async () => {});
    const mail = createSellRequestNotifier({ findContact: async () => contact, send });
    mail.notify({ event, request: {
      ...request, closedReason: 'Xe ngập nước', offers: [{ priceVnd: 425000000 }], decision: { priceVnd: 425000000 }, payments: [{ amountVnd: 7000000, reference: 'FT01' }],
      handover: { versions: [{ content: { plate: '30A-000.01', vin: 'TESTVN00000000001', condition: 'Xước cản sau' }, status: 'APPROVED' }] },
    } });
    await mail.settle();
    const [message] = send.mock.calls[0];
    expect(message).toMatchObject({ to: contact.email, subject: expect.stringContaining('SR-ABCD2345') });
    expect(message.html).toContain('/ban-xe?ho-so=request-id');
    expect(JSON.stringify(message)).not.toMatch(/410000000|440000000|425000000|400000001|0900000001|500000000|7000000|FT01|ngập nước|30A-000|TESTVIN|Xước/);
  });

  test('skips a customer without an address and logs nothing personal', async () => {
    const send = jest.fn();
    const mail = createSellRequestNotifier({ findContact: async () => ({ fullName: 'Khách Một' }), send });
    mail.notify({ event: 'QUOTED', request });
    await mail.settle();
    expect(send).not.toHaveBeenCalled();
    expect(logs.join()).not.toContain('Khách Một');
  });

  test('a failed e-mail keeps the saved quote and history, and logs no address', async () => {
    const repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
    const mail = createSellRequestNotifier({
      findContact: async () => contact, send: async () => { throw new Error('rejected khach@example.com'); },
    });
    const actions = createStaffSellRequestActions({
      sellRequests: repository, notify: mail.notify, customers: { namesOf: async () => new Map() },
    });
    const { ownerId, requestRef, ...data } = sellRequestRecord({ status: 'IN_REVIEW', assignee: { id: 'm', name: 'M' } });
    const { id } = await repository.createIfAbsent({ ownerId, requestRef }, data);
    await actions.quote({ id: 'm', name: 'M', roles: ['MANAGER'] }, id, {
      version: 1, checklist: reviewedChecklist, priceVnd: 430000000,
    });
    await mail.settle();
    expect(await repository.findById(id)).toMatchObject({ status: 'QUOTED', quotes: [{ version: 1 }], history: [{}, { action: 'QUOTE' }] });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('e-mail failed');
    expect(logs[0]).not.toContain('khach@example.com');
  });
});
