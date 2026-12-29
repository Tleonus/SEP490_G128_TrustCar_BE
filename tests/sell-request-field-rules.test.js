import { describe, expect, test } from '@jest/globals';
import { buildSignature, normalizeTerms } from '../src/helpers/sell_requests/domain/contract.js';
import { normalizeHandover } from '../src/helpers/sell_requests/domain/handover.js';
import { normalizeInspection } from '../src/helpers/sell_requests/domain/inspection.js';
import { buildPayment } from '../src/helpers/sell_requests/domain/payment.js';
import { normalizeRange } from '../src/helpers/sell_requests/domain/quote.js';
import { approvedRecord, contractTerms, signedRecord } from './helpers/contractRecords.js';
import { finishedInspection } from './helpers/fakeSellRequests.js';
import { handoverContent } from './helpers/handoverRecords.js';
import { contractSigned, inspecting, payment, sellRequestApi, STAFF } from './helpers/sellRequestApi.js';

const now = Date.parse('2026-12-31T03:00:00.000Z');
const wrongFields = action => {
  try {
    action();
    return [];
  } catch (error) {
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    return error.errors;
  }
};
const send = change => wrongFields(() => normalizeTerms({ ...contractTerms, ...change }, { complete: true, now }));

/** The frontend checks the same examples in fieldRules.test.js. */
const examples = {
  plate: { good: ['30A-123.45', '51g12345', '29LD-1234', '30 A 12345'], bad: ['ABC', '!!!', '30A-12', '30A-123456', '30A-123', '3A-12345'] },
  vin: { good: ['RN2KF4H7AM0123456', 'rn2kf4h7am0123456'], bad: ['123', 'RN2KF4H7AM012345', 'RN2KF4H7AM01234567', 'IN2KF4H7AM0123456', 'ON2KF4H7AM0123456', 'QN2KF4H7AM0123456'] },
  engineNumber: { good: ['PE-12345', '*1NZ 123*', 'G4F12'], bad: ['.', 'ABCDE', 'A123', 'PE_12345'] },
  ownerName: { good: ['Nguyễn Văn A', 'Công ty 3T', 'Vũ'], bad: ['123', '@@@', 'A1'] },
  year: { good: [1980, 2021, 2026], bad: [1979, 2027, 2100] },
  mileage: { good: [0, 42000, 2000000], bad: [2000001, 3000000] },
  minPriceVnd: { good: [20000000, 100000000000], bad: [9999999, 100000000001] },
};

describe('a contract sent to the Manager', () => {
  test.each(Object.entries(examples).flatMap(([field, { good }]) => good.map(value => [field, value])))('accepts %s = %s', (field, value) => {
    expect(send({ [field]: value })).toEqual([]);
  });

  test.each(Object.entries(examples).flatMap(([field, { bad }]) => bad.map(value => [field, value])))('refuses %s = %s', (field, value) => {
    expect(send({ [field]: value })).toContain(field);
  });

  test('names every wrong field at once, while a draft keeps them', () => {
    const wrong = { ownerName: '123', year: 2100, plate: 'ABC', vin: '123', engineNumber: '.', minPriceVnd: 1 };
    expect(send(wrong)).toEqual(expect.arrayContaining(Object.keys(wrong)));
    expect(normalizeTerms(wrong)).toMatchObject(wrong);
  });

  test('the model year follows the calendar in Vietnam', () => {
    const newYear = Date.parse('2026-12-31T17:00:00.000Z');
    expect(() => normalizeTerms({ ...contractTerms, year: 2027 }, { complete: true, now: newYear })).not.toThrow();
  });
});

describe('a handover record', () => {
  const sendOf = (record, change) => wrongFields(() => (
    normalizeHandover(record, { ...handoverContent, ...change }, { now, complete: true })
  ));

  test.each(['plate', 'vin', 'engineNumber'])('refuses a badly written %s, but not in a draft', field => {
    const [bad] = examples[field].bad;
    expect(sendOf(signedRecord(), { [field]: bad })).toEqual([field]);
    expect(normalizeHandover(signedRecord(), { [field]: bad }, { now })).toMatchObject({ [field]: bad });
  });

  test('accepts the odd number of a contract signed earlier', () => {
    const old = signedRecord({ vin: 'SK-123', plate: 'ABC' });
    expect(sendOf(old, { vin: 'sk 123', plate: 'ABC' })).toEqual([]);
    expect(sendOf(old, { vin: 'SK-124', plate: 'ABC' })).toEqual(['vin']);
  });
});

describe('prices and mileage of both appraisals', () => {
  test('name the wrong price', () => {
    const quote = given => wrongFields(() => normalizeRange(given, { complete: true }));
    expect(quote({ minVnd: 1, maxVnd: 5e8 })).toEqual(['minVnd']);
    expect(quote({ minVnd: 1, maxVnd: 9e15 })).toEqual(['minVnd', 'maxVnd']);
    expect(quote({ minVnd: 6e8, maxVnd: 5e8 })).toEqual(['maxVnd']);
    expect(normalizeRange({ minVnd: 1, maxVnd: 2 })).toEqual({ minVnd: 1, maxVnd: 2 });
  });

  test('name the wrong value of the second appraisal', () => {
    const items = finishedInspection.items.map(({ id }) => ({ id }));
    const offer = change => wrongFields(() => normalizeInspection(items, { ...finishedInspection, ...change }, { complete: true }));
    expect(offer({})).toEqual([]);
    expect(offer({ priceVnd: 520, mileage: 3000000 })).toEqual(['mileage', 'priceVnd']);
    expect(offer({ items: [] })).toEqual(['items']);
    expect(normalizeInspection(items, { items: [], priceVnd: 520 })).toMatchObject({ priceVnd: 520 });
  });
});

describe('signing and payment days', () => {
  const pay = receivedOn => wrongFields(() => buildPayment(signedRecord(), {
    amountVnd: contractTerms.payableVnd, method: 'CASH', receivedOn,
  }, { id: 'pay-1', recordedBy: {}, recordedAt: '', now }));

  test.each([['2026-12-29', false], ['1990-01-01', false], ['2027-01-01', false], ['2026-02-31', false], ['2026-12-30', true], ['2026-12-31', true]])(
    'signed on 30 December, paid on %s: %s', (day, ok) => { expect(pay(day)).toEqual(ok ? [] : ['receivedOn']); },
  );

  test('a day that does not exist is named when signing', () => {
    expect(wrongFields(() => buildSignature(approvedRecord(), { contractVersion: 1, signedOn: '2026-02-31' }, { by: {}, at: '', now }))).toEqual(['signedOn']);
  });
});

test('the API answers with the names of the wrong fields', async () => {
  const api = sellRequestApi();
  const visiting = await inspecting(api);
  const offer = await api.as('inspector').post(`${STAFF}/${visiting}/offer`, { version: 5, ...finishedInspection, priceVnd: 520 });
  expect([offer.status, offer.body.code, offer.body.errors]).toEqual([422, 'VALIDATION_ERROR', ['priceVnd']]);

  const other = sellRequestApi();
  const id = await contractSigned(other);
  const paid = await other.as('sales').post(`${STAFF}/${id}/payment`, { version: 13, ...payment, receivedOn: '2026-12-28' });
  expect([paid.status, paid.body.errors]).toEqual([422, ['receivedOn']]);
  expect((await other.as('sales').post(`${STAFF}/${id}/payment`, { version: 13, ...payment })).status).toBe(200);
});
