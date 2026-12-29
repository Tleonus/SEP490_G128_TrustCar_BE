import { describe, expect, test } from '@jest/globals';
import {
  approvedContract, buildContractVersion, buildSignature, decideContract, initialTerms, normalizeTerms,
  requireOtherContractApprover, requirePageRoom,
} from '../src/helpers/sell_requests/domain/contract.js';
import { activePayment, buildPayment, statusAfterPayment, voidPayment } from '../src/helpers/sell_requests/domain/payment.js';
import { offeredRecord, sellRequestRecord } from './helpers/fakeSellRequests.js';
import { approvedRecord, contractTerms, showroom, signedRecord } from './helpers/contractRecords.js';

const invalidFields = (...errors) => expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 422, errors });
const code = value => expect.objectContaining({ code: value });
const complete = change => () => normalizeTerms({ ...contractTerms, ...change }, { complete: true, now });
const at = '2026-12-31T20:00:00.000Z';
const now = Date.parse(at); // 03:00 on 1 January 2027 in Vietnam

describe('contract terms', () => {
  test('cleans text and keeps every value', () => {
    const terms = normalizeTerms({ ...contractTerms, ownerName: '  Khách   Một ', plate: ' 30a-000.01 ', variant: ' ', extraTerms: ' Dòng 1\nDòng 2 ' }, { complete: true, now });
    expect(terms).toEqual({ ...contractTerms, ownerName: 'Khách Một', plate: '30A-000.01', variant: null, extraTerms: 'Dòng 1\nDòng 2' });
  });

  test('a draft may be empty, a contract names every missing field', () => {
    expect(Object.values(normalizeTerms({})).every(value => value === null)).toBe(true);
    expect(() => normalizeTerms({ ...contractTerms, plate: '', feeVnd: null }, { complete: true, now })).toThrow(invalidFields('plate', 'feeVnd'));
  });

  test.each([
    ['ownerPhone', '12345'], ['ownerName', 'x'.repeat(101)], ['plate', 'x'.repeat(16)], ['vin', 'x'.repeat(31)],
    ['engineNumber', 'x'.repeat(31)], ['location', 'HOME'], ['minPriceVnd', 0], ['feeVnd', 1.5], ['payableVnd', '5000000'],
    ['durationDays', 0], ['durationDays', 366], ['extraTerms', 'x'.repeat(2001)], ['year', '2021'], ['mileage', -1],
  ])('refuses %s = %s even in a draft', (field, value) => {
    expect(() => normalizeTerms({ [field]: value })).toThrow(invalidFields(field));
  });

  test('refuses anything outside the contract, such as an id number', () => {
    expect(() => normalizeTerms({ citizenId: 'x' })).toThrow(invalidFields('citizenId'));
    for (const value of [null, [], 'x']) expect(() => normalizeTerms(value)).toThrow(code('VALIDATION_ERROR'));
  });

  test('the fee is below the minimum price', () => {
    expect(complete({ minPriceVnd: 15000000 })).toThrow(invalidFields('feeVnd'));
  });

  test.each([[5000000, true], [10000000, true], [4999999, false], [10000001, false]])('at the showroom an advance of %i: %s', (payableVnd, ok) => {
    if (ok) expect(complete({ payableVnd })).not.toThrow();
    else expect(complete({ payableVnd })).toThrow(invalidFields('payableVnd'));
  });

  test('the advance never exceeds the fee; a customer who keeps the car pays the whole fee', () => {
    expect(complete({ feeVnd: 6000000, payableVnd: 7000000 })).toThrow(invalidFields('payableVnd'));
    expect(complete({ location: 'WITH_CUSTOMER' })).toThrow(invalidFields('payableVnd'));
    expect(complete({ location: 'WITH_CUSTOMER', payableVnd: 15000000 })).not.toThrow();
    expect(complete({ location: 'WITH_CUSTOMER', feeVnd: 2000000, payableVnd: 2000000 })).not.toThrow();
  });

  test('starts from the request, with the mileage read at the showroom', () => {
    expect(initialTerms(offeredRecord(), 'Khách Một')).toMatchObject({
      ownerName: 'Khách Một', ownerPhone: '0900000001', make: 'Mazda', model: 'CX-5', year: 2021, mileage: 42000,
      durationDays: 90, plate: null, feeVnd: null,
    });
    const odd = sellRequestRecord();
    odd.assessmentSnapshot.submission.answers = { make: 'x'.repeat(200), year: 'cũ' };
    expect(initialTerms(odd, null)).toMatchObject({ make: null, year: null, mileage: null, ownerName: null });
  });
});

describe('versions and signing', () => {
  const by = { id: 'sales-1', name: 'Bán hàng' };

  test('versions increase by one and stop at 20', () => {
    const next = record => buildContractVersion(record, contractTerms, { showroom, submittedBy: by, submittedAt: at });
    expect(next(offeredRecord())).toMatchObject({ version: 1, status: 'PENDING', showroom });
    expect(next(approvedRecord()).version).toBe(2);
    expect(() => next({ contract: { versions: [{ version: 20 }] } })).toThrow(code('VALIDATION_ERROR'));
  });

  test('only the newest approved version counts', () => {
    const record = approvedRecord();
    expect(approvedContract(record).version).toBe(1);
    expect(approvedContract({ contract: decideContract(record.contract, { status: 'REOPENED' }) })).toBeNull();
    expect(approvedContract(offeredRecord())).toBeNull();
  });

  test('the sender cannot approve', () => {
    expect(() => requireOtherContractApprover(approvedRecord(), 'sales-1')).toThrow(code('SELF_APPROVAL_NOT_ALLOWED'));
    expect(() => requireOtherContractApprover(approvedRecord(), 'manager-1')).not.toThrow();
  });

  test('ten pages at most', () => {
    expect(() => requirePageRoom({ pages: Array(9) })).not.toThrow();
    expect(() => requirePageRoom({ pages: Array(10) })).toThrow(code('VALIDATION_ERROR'));
  });

  const sign = (change = {}, record = approvedRecord()) => () => buildSignature(record, { contractVersion: 1, signedOn: '2026-12-31', ...change }, { by, at, now });

  // Approved at 09:00 on 30 December in Vietnam.
  test.each(['2026-12-30', '2027-01-01'])('accepts the day %s', signedOn => {
    expect(sign({ signedOn })()).toEqual({ version: 1, signedOn, by, at });
  });

  test.each(['2026-12-29', '2027-01-02', '2026-02-30', undefined])('refuses the day %s', signedOn => {
    expect(sign({ signedOn })).toThrow(code('VALIDATION_ERROR'));
  });

  test('needs pages and the approved version', () => {
    const empty = approvedRecord();
    empty.contract.pages = [];
    expect(sign({}, empty)).toThrow(code('CONTRACT_PAGES_REQUIRED'));
    expect(sign({ contractVersion: 2 })).toThrow(code('SELL_REQUEST_STATE_CONFLICT'));
  });
});

describe('payment', () => {
  const by = { id: 'sales-1', name: 'Bán hàng' };
  const input = { amountVnd: 7000000, method: 'TRANSFER', receivedOn: '2026-12-31', reference: ' FT01 ' };
  const pay = (change = {}) => () => buildPayment(signedRecord(), { ...input, ...change }, { id: 'pay-1', recordedBy: by, recordedAt: at, now });

  test('keeps the reference of a transfer only', () => {
    expect(pay()()).toMatchObject({ id: 'pay-1', amountVnd: 7000000, reference: 'FT01', voidedAt: null });
    expect(pay({ method: 'CASH' })().reference).toBeNull();
  });

  test.each([
    [{ amountVnd: 6999999 }, 'PAYMENT_AMOUNT_MISMATCH'], [{ amountVnd: '7000000' }, 'PAYMENT_AMOUNT_MISMATCH'],
    [{ method: 'CARD' }, 'VALIDATION_ERROR'], [{ reference: ' ' }, 'VALIDATION_ERROR'], [{ reference: 'x'.repeat(101) }, 'VALIDATION_ERROR'],
    [{ receivedOn: '2027-01-02' }, 'VALIDATION_ERROR'], [{ receivedOn: 'x' }, 'VALIDATION_ERROR'],
  ])('refuses %j', (change, expected) => {
    expect(pay(change)).toThrow(code(expected));
  });

  test('the place of the car decides the next state', () => {
    expect(statusAfterPayment(signedRecord())).toBe('AWAITING_HANDOVER');
    expect(statusAfterPayment(signedRecord({ location: 'WITH_CUSTOMER' }))).toBe('CONSIGNMENT_ACTIVE');
  });

  test('voiding keeps the entry in the list', () => {
    const record = { payments: [pay()()] };
    const payments = voidPayment(record, { voidedBy: by, voidedAt: at, voidReason: 'Ghi nhầm' });
    expect(payments).toEqual([{ ...record.payments[0], voidedBy: by, voidedAt: at, voidReason: 'Ghi nhầm' }]);
    expect(activePayment({ payments })).toBeNull();
    expect(() => voidPayment({ payments }, {})).toThrow(code('SELL_REQUEST_STATE_CONFLICT'));
  });
});
