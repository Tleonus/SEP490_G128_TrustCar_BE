/**
 * @file helpers/purchase_requests/domain/status.js
 * @description States of a purchase request, what may be done in each, and its error codes.
 */

import { AppError } from '../../../utils/apiResponse.js';

export const PurchaseStatus = Object.freeze({
  SUBMITTED: 'SUBMITTED', DEPOSIT_OFFERED: 'DEPOSIT_OFFERED', DEPOSIT_PENDING: 'DEPOSIT_PENDING',
  VISIT_READY: 'VISIT_READY', CANCELLED: 'CANCELLED',
});
export const PaymentPlan = Object.freeze({ FULL: 'FULL', LOAN: 'LOAN', UNDECIDED: 'UNDECIDED' });
export const DepositChoice = Object.freeze({ DEPOSIT: 'DEPOSIT', NO_DEPOSIT: 'NO_DEPOSIT' });

/** Where the money of the request's deposit stands; null when there is no deposit to follow. */
export const DepositState = Object.freeze({
  PENDING: 'PENDING', PAID: 'PAID', REFUND_PENDING: 'REFUND_PENDING', REFUNDED: 'REFUNDED',
});

export const PurchaseAction = Object.freeze({
  SUBMIT: 'SUBMIT', CREATE_FOR_CUSTOMER: 'CREATE_FOR_CUSTOMER', CONFIRM: 'CONFIRM', CANCEL: 'CANCEL', REASSIGN: 'REASSIGN',
  ADD_SLIP: 'ADD_SLIP', START_DEPOSIT: 'START_DEPOSIT', SKIP_DEPOSIT: 'SKIP_DEPOSIT',
  DEPOSIT_PAID: 'DEPOSIT_PAID', DEPOSIT_ENDED: 'DEPOSIT_ENDED', DEPOSIT_REVIEW: 'DEPOSIT_REVIEW',
  DEPOSIT_REFUNDED: 'DEPOSIT_REFUNDED', MOVE_VISIT: 'MOVE_VISIT',
});

const { SUBMITTED, DEPOSIT_OFFERED, DEPOSIT_PENDING, VISIT_READY, CANCELLED } = PurchaseStatus;
export const OPEN_PURCHASE_STATUSES = Object.freeze([SUBMITTED, DEPOSIT_OFFERED, DEPOSIT_PENDING, VISIT_READY]);
export const isOpenStatus = status => OPEN_PURCHASE_STATUSES.includes(status);

/** `to: null` keeps the state. */
const transitions = Object.freeze({
  [PurchaseAction.CONFIRM]: { from: [SUBMITTED], to: DEPOSIT_OFFERED },
  [PurchaseAction.CANCEL]: { from: OPEN_PURCHASE_STATUSES, to: CANCELLED },
  [PurchaseAction.REASSIGN]: { from: OPEN_PURCHASE_STATUSES, to: null },
  [PurchaseAction.ADD_SLIP]: { from: [DEPOSIT_OFFERED, VISIT_READY], to: null },
  [PurchaseAction.START_DEPOSIT]: { from: [DEPOSIT_OFFERED, VISIT_READY], to: DEPOSIT_PENDING },
  [PurchaseAction.SKIP_DEPOSIT]: { from: [DEPOSIT_OFFERED], to: VISIT_READY },
});

const errors = Object.freeze({
  VALIDATION_ERROR: [422, 'Dữ liệu không hợp lệ. Vui lòng kiểm tra lại.'],
  REASON_REQUIRED: [422, 'Vui lòng nhập lý do.'],
  UNAUTHENTICATED: [401, 'Vui lòng đăng nhập.'],
  FORBIDDEN: [403, 'Bạn không phụ trách đơn này.'],
  PURCHASE_NOT_FOUND: [404, 'Không tìm thấy đơn mua xe.'],
  CUSTOMER_NOT_FOUND: [404, 'Không tìm thấy khách hàng có tài khoản.'],
  PURCHASE_ALREADY_OPEN: [409, 'Bạn đã có đơn mua chưa kết thúc cho xe này.'],
  PURCHASE_REFERENCE_CONFLICT: [409, 'Mã gửi đã được dùng cho đơn khác.'],
  PURCHASE_STATE_CONFLICT: [409, 'Đơn đã thay đổi. Vui lòng tải lại.'],
  PURCHASE_REQUIRED: [409, 'Hãy gửi đơn mua xe trước khi đặt cọc.'],
  PURCHASE_DEPOSIT_PAID: [409, 'Đơn này có tiền cọc chưa xử lý xong. Vui lòng liên hệ showroom.'],
  PURCHASE_VISIT_PASSED: [409, 'Đã qua giờ hẹn xem xe.'],
  DEPOSIT_POLICY_CHANGED: [409, 'Chính sách cọc vừa thay đổi. Vui lòng đọc lại trước khi đồng ý.'],
  VISIT_TOO_FAR_FOR_DEPOSIT: [409, 'Showroom chỉ nhận cọc khi giờ hẹn trong 7 ngày tới.'],
  POLICY_SLIP_REQUIRED: [422, 'Cần tải ảnh phiếu chính sách khách đã ký trước khi ghi nhận cọc.'],
  PURCHASE_LIMIT_REACHED: [429, 'Bạn đã gửi quá nhiều đơn trong 24 giờ. Vui lòng thử lại sau.'],
  PURCHASE_UNAVAILABLE: [503, 'Tạm thời chưa thể xử lý đơn mua xe. Vui lòng thử lại.'],
});

export const isPurchaseErrorCode = code => Object.hasOwn(errors, code ?? '');

/** `fields` names the inputs that have to be corrected. */
export function purchaseError(code, fields) {
  const [statusCode, message] = errors[code];
  return new AppError(message, statusCode, code, fields ?? null);
}

/** Money the showroom still holds: such a request cannot simply be cancelled. */
export const holdsMoney = ({ depositState }) => [DepositState.PAID, DepositState.REFUND_PENDING].includes(depositState);

/**
 * State after `action`, or a conflict when the current state does not allow it.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-018
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-025
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-027
 */
export function nextStatus(action, record) {
  const rule = transitions[action];
  if (!rule?.from.includes(record.status)) throw purchaseError('PURCHASE_STATE_CONFLICT');
  const refusedWithMoney = [PurchaseAction.CANCEL, PurchaseAction.START_DEPOSIT, PurchaseAction.ADD_SLIP];
  if (refusedWithMoney.includes(action) && holdsMoney(record)) throw purchaseError('PURCHASE_DEPOSIT_PAID');
  return rule.to ?? record.status;
}
