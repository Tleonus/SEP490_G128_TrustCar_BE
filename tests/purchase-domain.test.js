/**
 * @file purchase-domain.test.js
 * @description The rules of a purchase request without a database: states, hold times, policy
 * text, typed input and what a deposit change means.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md
 */

import { changeForDeposit } from '../src/helpers/purchase_requests/domain/depositChange.js';
import {
  assertDepositTime, paidHoldUntil, refundBaseAfterMove, refundDeadline, unpaidHoldUntil,
} from '../src/helpers/purchase_requests/domain/holdTime.js';
import { buildPolicy, isIntact, viewOfPolicy } from '../src/helpers/purchase_requests/domain/policy.js';
import { nextStatus } from '../src/helpers/purchase_requests/domain/status.js';
import { noteOf, readPurchase, reasonOf } from '../src/helpers/purchase_requests/input.js';

const HOUR = 3600000;
const visitAt = new Date('2027-01-05T03:00:00Z'); // 10:00 in Vietnam
const before = hours => new Date(visitAt.getTime() - hours * HOUR);

describe('states', () => {
  it.each([
    ['CONFIRM', { status: 'SUBMITTED' }, 'DEPOSIT_OFFERED'],
    ['START_DEPOSIT', { status: 'VISIT_READY', depositState: 'REFUNDED' }, 'DEPOSIT_PENDING'],
    ['SKIP_DEPOSIT', { status: 'DEPOSIT_OFFERED' }, 'VISIT_READY'],
    ['CANCEL', { status: 'DEPOSIT_PENDING', depositState: 'PENDING' }, 'CANCELLED'],
    ['ADD_SLIP', { status: 'VISIT_READY' }, 'VISIT_READY'],
  ])('%s from %j gives %s', (action, record, to) => expect(nextStatus(action, record)).toBe(to));

  it.each([
    ['CONFIRM', { status: 'DEPOSIT_OFFERED' }, 'PURCHASE_STATE_CONFLICT'],
    ['START_DEPOSIT', { status: 'SUBMITTED' }, 'PURCHASE_STATE_CONFLICT'],
    ['CANCEL', { status: 'CANCELLED' }, 'PURCHASE_STATE_CONFLICT'],
    ['CANCEL', { status: 'VISIT_READY', depositState: 'PAID' }, 'PURCHASE_DEPOSIT_PAID'],
    ['START_DEPOSIT', { status: 'VISIT_READY', depositState: 'REFUND_PENDING' }, 'PURCHASE_DEPOSIT_PAID'],
  ])('%s from %j is refused with %s', (action, record, code) => {
    expect(() => nextStatus(action, record)).toThrow(expect.objectContaining({ code }));
  });
});

describe('time', () => {
  it('an unpaid hold lasts 24 hours but never past the visit (REQ-020)', () => {
    expect(unpaidHoldUntil(before(48), visitAt, 24 * HOUR)).toEqual(before(24));
    expect(unpaidHoldUntil(before(3), visitAt, 24 * HOUR)).toEqual(visitAt);
  });

  it('a paid hold lasts to the end of the visit day in Vietnam (REQ-021)', () => {
    expect(paidHoldUntil(visitAt).toISOString()).toBe('2027-01-05T16:59:59.999Z');
  });

  it('a deposit needs a visit in the next 7 days (REQ-019, REQ-038)', () => {
    expect(() => assertDepositTime(before(7 * 24), visitAt)).not.toThrow();
    expect(() => assertDepositTime(new Date(before(7 * 24) - 1), visitAt)).toThrow(expect.objectContaining({ code: 'VISIT_TOO_FAR_FOR_DEPOSIT' }));
    expect(() => assertDepositTime(visitAt, visitAt)).toThrow(expect.objectContaining({ code: 'PURCHASE_VISIT_PASSED' }));
  });

  it('moving the visit inside the last 12 hours does not win the refund back', () => {
    const later = new Date(visitAt.getTime() + 24 * HOUR);
    expect(refundDeadline(visitAt)).toEqual(before(12));
    expect(refundBaseAfterMove(visitAt, later, before(12))).toEqual(later);
    expect(refundBaseAfterMove(visitAt, later, before(11))).toEqual(visitAt);
  });

  it('an earlier visit does not shorten the refund deadline the customer agreed to', () => {
    const earlier = new Date(visitAt.getTime() - 7 * HOUR);
    expect(refundBaseAfterMove(visitAt, earlier, before(20))).toEqual(visitAt);
  });
});

describe('policy (REQ-013, REQ-014)', () => {
  const terms = {
    car: { vehicleCode: 'TC-1', title: 'Mazda CX-5', priceVnd: 700000000 }, visitAt, holdHours: 24,
    amounts: { minAmount: 7000000, maxAmount: 70000000 }, showroom: { name: 'TrustCar', address: 'Hà Nội', phone: '0900' },
  };

  it('is the same text for the same terms and another version for any other', () => {
    const { version } = buildPolicy(terms);
    expect(buildPolicy(terms).version).toBe(version);
    expect(buildPolicy({ ...terms, visitAt: before(1) }).version).not.toBe(version);
    expect(buildPolicy({ ...terms, car: { ...terms.car, priceVnd: 1 } }).version).not.toBe(version);
  });

  it('covers all seven situations, suggests the smallest deposit and can be checked later', () => {
    const policy = buildPolicy(terms);
    expect(policy.content.cases.map(({ code }) => code)).toEqual([
      'BUY', 'CANCEL_EARLY', 'CANCEL_LATE', 'VISIT_NOT_BUY', 'SHOWROOM_WITHDRAWS', 'LOAN_REFUSED', 'MISMATCH',
    ]);
    expect(policy.content).toMatchObject({ suggestedAmountVnd: 7000000, refundDeadline: before(12).toISOString() });
    expect(viewOfPolicy(policy)).toEqual({ version: policy.version, ...policy.content });
    expect(isIntact(policy)).toBe(true);
    expect(isIntact({ ...policy, text: policy.text.replace('7000000', '1') })).toBe(false);
  });
});

describe('input (REQ-001)', () => {
  const input = { contactPhone: '0900 000 001', paymentPlan: 'LOAN', desiredPriceVnd: null, note: '  Xe đẹp ' };

  it('is cleaned', () => expect(readPurchase(input)).toEqual({ contactPhone: '0900000001', paymentPlan: 'LOAN', desiredPriceVnd: null, note: 'Xe đẹp' }));

  it.each([[{ contactPhone: '12' }, 'contactPhone'], [{ paymentPlan: 'GOLD' }, 'paymentPlan'], [{ desiredPriceVnd: 1.5 }, 'desiredPriceVnd'], [{ note: 'x'.repeat(501) }, 'note']])(
    '%j names the wrong field', (wrong, field) => {
      expect(() => readPurchase({ ...input, ...wrong })).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR', errors: [expect.objectContaining({ field })] }));
    },
  );

  it('staff have to give a reason; customers may leave it out', () => {
    expect(() => reasonOf('  ')).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
    expect(noteOf('  ')).toBeNull();
  });
});

describe('a deposit changed', () => {
  const record = { status: 'DEPOSIT_PENDING', depositId: 'd1', depositState: 'PENDING', scheduledAt: visitAt.toISOString() };
  const deposit = (status, paymentStatus) => ({ _id: 'd1', status, paymentStatus });
  const change = (stored, seen, now = before(24)) => changeForDeposit({ ...record, ...stored }, seen, now);

  it('paid makes the request ready for the visit (REQ-017)', () => {
    expect(change({}, deposit('DEPOSIT_PAID', 'DEPOSIT_PAID'))).toMatchObject({ action: 'DEPOSIT_PAID', set: { status: 'VISIT_READY', depositState: 'PAID' } });
  });

  it('unpaid and ended goes back to the choice, or stays without a deposit once the visit began (REQ-020)', () => {
    const ended = deposit('EXPIRED', 'UNPAID');
    expect(change({}, ended).set).toEqual({ depositState: null, status: 'DEPOSIT_OFFERED', depositChoice: null });
    expect(change({}, ended, visitAt).set).toEqual({ depositState: null, status: 'VISIT_READY', depositChoice: 'NO_DEPOSIT' });
  });

  it('paid and ended waits for a Manager (REQ-024)', () => {
    expect(change({ status: 'VISIT_READY', depositState: 'PAID' }, deposit('EXPIRED', 'REFUND_PENDING'))).toEqual({
      action: 'DEPOSIT_REVIEW', set: { depositState: 'REFUND_PENDING', reviewRequired: true },
    });
  });

  it('means nothing twice, for another deposit, or without a request', () => {
    expect(change({ depositState: 'PAID' }, deposit('DEPOSIT_PAID', 'DEPOSIT_PAID'))).toBeNull();
    expect(change({ depositId: 'other' }, deposit('EXPIRED', 'UNPAID'))).toBeNull();
    expect(changeForDeposit(null, deposit('EXPIRED', 'UNPAID'), visitAt)).toBeNull();
  });
});
