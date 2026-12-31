/**
 * @file helpers/purchase_requests/domain/policy.js
 * @description The deposit policy a customer agrees to. Its version is the SHA-256 of the whole
 * text, so any change of price, visit time or settings asks the customer to read it again, and a
 * stored agreement can be checked later.
 */

import { createHash } from 'node:crypto';
import { MAX_DAYS_BEFORE_VISIT, paidHoldUntil, REFUND_HOURS_BEFORE_VISIT, refundDeadline } from './holdTime.js';

export const POLICY_TEXT_VERSION = 1;
const RESCHEDULE_HOURS_AFTER_VISIT = 24;

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh',
});
const at = value => dateTime.format(value);

/** Code, situation, and what happens to the money. */
const casesFor = visitAt => [
  ['BUY', 'Bạn mua xe', 'Tiền cọc được trừ vào giá bán.'],
  ['CANCEL_EARLY', `Bạn báo hủy trước ${at(refundDeadline(visitAt))} (trước giờ hẹn ít nhất ${REFUND_HOURS_BEFORE_VISIT} giờ)`, 'Hoàn đủ tiền cọc.'],
  ['CANCEL_LATE', `Bạn báo hủy sau mốc trên, hoặc không đến và không đổi lịch trong ${RESCHEDULE_HOURS_AFTER_VISIT} giờ sau giờ hẹn`, 'Showroom giữ tiền cọc.'],
  ['VISIT_NOT_BUY', 'Bạn đến xem đúng hẹn nhưng không mua', 'Hoàn đủ tiền cọc.'],
  ['SHOWROOM_WITHDRAWS', 'Showroom không bán xe đã nhận cọc', 'Hoàn đủ tiền cọc và trả thêm một khoản bằng tiền cọc.'],
  ['LOAN_REFUSED', 'Bạn vay mua xe và ngân hàng từ chối bằng văn bản', 'Hoàn đủ tiền cọc.'],
  ['MISMATCH', 'Xe không đúng mô tả, hoặc có trở ngại khách quan', 'Hoàn đủ tiền cọc.'],
].map(([code, situation, result]) => ({ code, situation, result }));

export const hashOf = text => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-013
 * @param {{ car: { vehicleCode: string, title: string, priceVnd: number }, visitAt: Date, holdHours: number,
 *   amounts: { minAmount: number, maxAmount: number }, showroom: { name: string, address: string, phone: string } }} terms
 * @returns {{ version: string, text: string, content: object }} `text` is stored word for word.
 */
export function buildPolicy({ car, visitAt, holdHours, amounts, showroom }) {
  const content = {
    textVersion: POLICY_TEXT_VERSION,
    showroom: { name: showroom.name, address: showroom.address, phone: showroom.phone },
    car: { vehicleCode: car.vehicleCode, title: car.title },
    listedPriceVnd: car.priceVnd,
    minAmountVnd: amounts.minAmount,
    maxAmountVnd: amounts.maxAmount,
    suggestedAmountVnd: amounts.minAmount,
    visitAt: visitAt.toISOString(),
    refundDeadline: refundDeadline(visitAt).toISOString(),
    paidHoldUntil: paidHoldUntil(visitAt).toISOString(),
    terms: [
      `Giá bán về sau không cao hơn giá niêm yết ghi ở đây.`,
      `Bạn có ${holdHours} giờ để trả cọc, nhưng không quá giờ hẹn. Quá hạn thì showroom mở bán lại xe.`,
      `Khi đã trả cọc, xe được giữ cho bạn đến ${at(paidHoldUntil(visitAt))}.`,
      `Showroom chỉ nhận cọc khi giờ hẹn trong ${MAX_DAYS_BEFORE_VISIT} ngày tới.`,
    ],
    cases: casesFor(visitAt),
  };
  const text = JSON.stringify(content);
  return { version: hashOf(text), text, content };
}

export const viewOfPolicy = ({ version, text }) => ({ version, ...JSON.parse(text) });
/** Whether a stored agreement still is what the customer accepted. */
export const isIntact = ({ version, text }) => hashOf(text) === version;
