/**
 * @file purchase-vnpay-safety.test.js
 * @description No valid VNPay payment is ever lost: older pages, late money, paying twice; and
 * nothing that signs a payment reaches the log.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (REQ-031 – REQ-034, AC-07, AC-09)
 */

import { jest } from '@jest/globals';
import { setupVnpayFakes } from './helpers/fakeVnpayIpnModels.js';
import { default as Deposit } from '../src/app/deposits/model.js';
import { handleVnpayIpn } from '../src/app/vnpay/service.js';
import { createVnpayPaymentIntent } from '../src/app/deposits/service.js';
import { buildPaymentUrl, signParams } from '../src/helpers/vnpay/vnpayService.js';

const SECRET = 'TESTSECRET_4A6D5F8C2B9E1A7D';
const ENV = {
  VNPAY_TMN_CODE: 'TMNTEST', VNPAY_HASH_SECRET: SECRET,
  VNPAY_RETURN_URL: 'https://staging.trustcar.vn/dat-coc/vnpay-return',
  VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', VNPAY_TIMEOUT_MINUTES: '15',
};
const before = { ...process.env };
const fakes = setupVnpayFakes();

beforeEach(() => { fakes.reset(); Object.assign(process.env, ENV); });
afterAll(() => { process.env = before; });

const add = (extra = {}) => fakes.addDeposit({
  _id: 'dep-1', depositCode: 'DC-261231-ABC123', carId: 'car-1', userId: 'user-1', customerId: 'cust-1',
  depositAmount: 5_000_000, status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', holdActive: true,
  vnpayTxnRef: 'REF-NEW', vnpayTxnRefs: ['REF-OLD', 'REF-NEW'], expiresAt: new Date(Date.now() + 600_000), ...extra,
});
const pay = (txnRef, transactionNo, extra = {}) => {
  const query = {
    vnp_TxnRef: txnRef, vnp_TransactionNo: transactionNo, vnp_Amount: '500000000', vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00', vnp_BankCode: 'NCB', vnp_PayDate: '20261231103045', ...extra,
  };
  return handleVnpayIpn({ query: { ...query, vnp_SecureHash: signParams(query, SECRET) } });
};
const stored = () => fakes.deposits[0];

it('a payment on an older page confirms the deposit (REQ-031)', async () => {
  add();
  expect(await pay('REF-OLD', '100')).toMatchObject({ RspCode: '00', outcome: 'APPLIED' });
  expect(stored()).toMatchObject({ status: 'DEPOSIT_PAID', paymentStatus: 'DEPOSIT_PAID', vnpayTransactionNo: '100' });
});

it('a deposit from before this change is still found by its only reference', async () => {
  add({ vnpayTxnRefs: undefined });
  expect((await pay('REF-NEW', '100')).outcome).toBe('APPLIED');
});

it('asking for a new link keeps the references already issued (REQ-031)', async () => {
  add({ vnpayTxnRef: 'REF-FIRST', vnpayTxnRefs: undefined });
  const update = jest.spyOn(Deposit, 'findOneAndUpdate').mockImplementationOnce(async () => stored());
  const { vnpTxnRef } = await createVnpayPaymentIntent({ user: { _id: 'user-1' }, depositId: 'dep-1', ipAddress: '1.1.1.1' });
  expect(update.mock.calls.at(-1)[1].$addToSet).toEqual({ vnpayTxnRefs: { $each: ['REF-FIRST', vnpTxnRef] } });
});

it.each(['EXPIRED', 'CANCELLED'])('money for a deposit already %s waits for a refund (REQ-032)', async (status) => {
  add({ status, holdActive: false });
  expect(await pay('REF-NEW', '100')).toMatchObject({ RspCode: '00', outcome: 'LATE_PAYMENT' });
  expect(stored()).toMatchObject({
    status, holdActive: false, paymentStatus: 'REFUND_PENDING', paymentReference: '100', reviewRequired: true,
  });
});

it('a second payment is stored as extra money, once (REQ-033)', async () => {
  add();
  await pay('REF-OLD', '100');
  expect(await pay('REF-NEW', '200')).toMatchObject({ RspCode: '00', outcome: 'EXTRA_PAYMENT' });
  expect((await pay('REF-NEW', '200')).outcome).toBe('DUPLICATE');
  expect(stored()).toMatchObject({ status: 'DEPOSIT_PAID', vnpayTransactionNo: '100', reviewRequired: true });
  expect(stored().extraPayments).toEqual([expect.objectContaining({ txnRef: 'REF-NEW', transactionNo: '200', amount: 5_000_000 })]);
});

it('money after staff already confirmed a transfer is extra too', async () => {
  add({ status: 'DEPOSIT_PAID', paymentStatus: 'DEPOSIT_PAID' });
  expect((await pay('REF-NEW', '300')).outcome).toBe('EXTRA_PAYMENT');
});

it('a payment we failed to store can be sent again', async () => {
  add();
  Deposit.findOneAndUpdate.mockImplementationOnce(() => ({ lean: async () => { throw new Error('database down'); } }));
  expect(await pay('REF-NEW', '100')).toMatchObject({ RspCode: '99', outcome: 'FAILED' });
  expect(await pay('REF-NEW', '100')).toMatchObject({ RspCode: '00', outcome: 'APPLIED' });
});

it('neither the signature, the signed data nor the payment link is logged (REQ-034)', async () => {
  const lines = [];
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((level) => (
    jest.spyOn(console, level).mockImplementation((...args) => { lines.push(JSON.stringify(args)); })
  ));
  const deposit = add();
  const { paymentUrl } = buildPaymentUrl({ deposit, ipAddress: '1.1.1.1', now: new Date() });
  await pay('REF-NEW', '100');
  spies.forEach((spy) => spy.mockRestore());
  const text = lines.join('\n');
  expect(text).not.toContain(new URL(paymentUrl).searchParams.get('vnp_SecureHash'));
  expect(text).not.toMatch(/https?:\/\/|vnp_IpAddr|secretLen/);
});
