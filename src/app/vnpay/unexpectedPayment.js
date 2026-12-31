/**
 * @file vnpay/unexpectedPayment.js
 * @description Valid VNPay money that cannot confirm its deposit: the hold already ended, or the
 * deposit was already paid. The money is always recorded, so staff can give it back.
 */

import Deposit from '../deposits/model.js';
import {
  DepositAction, DepositPaymentStatus, DepositStatus, IpnOutcome,
} from '../../constants/depositConstants.js';
import { parseVnpDate } from '../../helpers/vnpay/vnpayService.js';

const ENDED = [DepositStatus.EXPIRED, DepositStatus.CANCELLED];

const entry = note => ({ action: DepositAction.VNPAY_IPN_APPLIED, at: new Date(), actorId: null, result: 'SUCCESS', note });

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-032 */
const recordLatePayment = (deposit, query) => Deposit.findOneAndUpdate(
  { _id: deposit._id, status: { $in: ENDED }, paymentStatus: DepositPaymentStatus.UNPAID },
  {
    $set: {
      paymentStatus: DepositPaymentStatus.REFUND_PENDING,
      paidAt: new Date(),
      paymentReference: query.vnp_TransactionNo,
      vnpayTransactionNo: query.vnp_TransactionNo,
      vnpayBankCode: query.vnp_BankCode || null,
      vnpayPayDate: parseVnpDate(query.vnp_PayDate) || new Date(),
      vnpayResponseCode: query.vnp_ResponseCode || null,
      reviewRequired: true,
      reviewNote: 'Tiền VNPay về sau khi lượt giữ xe đã kết thúc. Cần hoàn tiền cho khách.',
    },
    $push: { history: entry(`Late payment, TxnNo ${query.vnp_TransactionNo}`) },
  },
  { new: true },
).lean();

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-033 */
const recordExtraPayment = (deposit, query) => Deposit.findOneAndUpdate(
  {
    _id: deposit._id,
    paymentStatus: { $ne: DepositPaymentStatus.UNPAID },
    vnpayTransactionNo: { $ne: query.vnp_TransactionNo },
    'extraPayments.transactionNo': { $ne: query.vnp_TransactionNo },
  },
  {
    $set: { reviewRequired: true, reviewNote: 'Khách đã trả cọc hai lần. Cần hoàn khoản thừa.' },
    $push: {
      extraPayments: {
        txnRef: query.vnp_TxnRef, transactionNo: query.vnp_TransactionNo, amount: Number(query.vnp_Amount) / 100,
        bankCode: query.vnp_BankCode || null, receivedAt: new Date(),
      },
      history: entry(`Extra payment, TxnNo ${query.vnp_TransactionNo}`),
    },
  },
  { new: true },
).lean();

/**
 * Records a payment the normal confirmation refused.
 * @returns {Promise<{ outcome: string, deposit: object }|null>} null when this very transaction is
 *   already stored on the deposit, or when it has no transaction number to refund by.
 */
export async function recordUnexpectedPayment(deposit, query) {
  if (!query.vnp_TransactionNo) return null;
  const late = await recordLatePayment(deposit, query);
  if (late) return { outcome: IpnOutcome.LATE_PAYMENT, deposit: late };
  const extra = await recordExtraPayment(deposit, query);
  return extra && { outcome: IpnOutcome.EXTRA_PAYMENT, deposit: extra };
}
