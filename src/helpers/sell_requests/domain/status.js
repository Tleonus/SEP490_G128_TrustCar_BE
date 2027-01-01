/**
 * @file helpers/sell_requests/domain/status.js
 * @description States of a sell request, the only transitions allowed between them, and the
 * errors every layer of the feature raises. Pure: no database, no clock.
 */

export const SellRequestStatus = Object.freeze({
  SUBMITTED: 'SUBMITTED',
  IN_REVIEW: 'IN_REVIEW',
  QUOTED: 'QUOTED',
  VISIT_SCHEDULED: 'VISIT_SCHEDULED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
  VISIT_MISSED: 'VISIT_MISSED',
  INSPECTING: 'INSPECTING',
  OFFERED: 'OFFERED',
  SALE_AGREED: 'SALE_AGREED',
  PURCHASE_REVIEW: 'PURCHASE_REVIEW',
  PURCHASE_APPROVED: 'PURCHASE_APPROVED',
  CONSIGNMENT_REQUESTED: 'CONSIGNMENT_REQUESTED',
  RETURNED: 'RETURNED',
  CONTRACT_REVIEW: 'CONTRACT_REVIEW',
  CONTRACT_APPROVED: 'CONTRACT_APPROVED',
  CONTRACT_SIGNED: 'CONTRACT_SIGNED',
  AWAITING_HANDOVER: 'AWAITING_HANDOVER',
  HANDOVER_REVIEW: 'HANDOVER_REVIEW',
  CONSIGNMENT_ACTIVE: 'CONSIGNMENT_ACTIVE',
});

export const SellRequestAction = Object.freeze({
  SUBMIT: 'SUBMIT',
  EDIT: 'EDIT',
  CLAIM: 'CLAIM',
  SAVE_REVIEW: 'SAVE_REVIEW',
  QUOTE: 'QUOTE',
  REJECT: 'REJECT',
  REASSIGN: 'REASSIGN',
  ACCEPT: 'ACCEPT',
  REQUEST_REAPPRAISAL: 'REQUEST_REAPPRAISAL',
  RESCHEDULE: 'RESCHEDULE',
  WITHDRAW: 'WITHDRAW',
  ARRIVE: 'ARRIVE',
  MISS_VISIT: 'MISS_VISIT',
  SAVE_INSPECTION: 'SAVE_INSPECTION',
  CHANGE_PHOTOS: 'CHANGE_PHOTOS',
  DELAY_INSPECTION: 'DELAY_INSPECTION',
  OFFER: 'OFFER',
  RETURN_CAR: 'RETURN_CAR',
  SELL: 'SELL',
  CONSIGN: 'CONSIGN',
  DECLINE_OFFER: 'DECLINE_OFFER',
  CHANGE_SLIPS: 'CHANGE_SLIPS',
  CANCEL_DECISION: 'CANCEL_DECISION',
  SEND_PURCHASE: 'SEND_PURCHASE',
  APPROVE_PURCHASE: 'APPROVE_PURCHASE',
  REJECT_PURCHASE: 'REJECT_PURCHASE',
  CLAIM_CONTRACT: 'CLAIM_CONTRACT',
  REASSIGN_CONTRACT: 'REASSIGN_CONTRACT',
  SAVE_CONTRACT: 'SAVE_CONTRACT',
  SUBMIT_CONTRACT: 'SUBMIT_CONTRACT',
  APPROVE_CONTRACT: 'APPROVE_CONTRACT',
  REJECT_CONTRACT: 'REJECT_CONTRACT',
  REOPEN_CONTRACT: 'REOPEN_CONTRACT',
  CHANGE_PAGES: 'CHANGE_PAGES',
  SIGN_CONTRACT: 'SIGN_CONTRACT',
  RECORD_PAYMENT: 'RECORD_PAYMENT',
  VOID_PAYMENT: 'VOID_PAYMENT',
  STOP_CONTRACT: 'STOP_CONTRACT',
  CLAIM_HANDOVER: 'CLAIM_HANDOVER',
  REASSIGN_HANDOVER: 'REASSIGN_HANDOVER',
  SAVE_HANDOVER: 'SAVE_HANDOVER',
  CHANGE_HANDOVER_FILES: 'CHANGE_HANDOVER_FILES',
  SUBMIT_HANDOVER: 'SUBMIT_HANDOVER',
  APPROVE_HANDOVER: 'APPROVE_HANDOVER',
  REJECT_HANDOVER: 'REJECT_HANDOVER',
});

const {
  SUBMITTED, IN_REVIEW, QUOTED, VISIT_SCHEDULED, REJECTED, WITHDRAWN, VISIT_MISSED, INSPECTING, OFFERED,
  SALE_AGREED, PURCHASE_REVIEW, PURCHASE_APPROVED, CONSIGNMENT_REQUESTED, RETURNED,
  CONTRACT_REVIEW, CONTRACT_APPROVED, CONTRACT_SIGNED, AWAITING_HANDOVER, HANDOVER_REVIEW, CONSIGNMENT_ACTIVE,
} = SellRequestStatus;

const claimedStatuses = [
  IN_REVIEW, QUOTED, VISIT_SCHEDULED, VISIT_MISSED, INSPECTING, OFFERED, SALE_AGREED, PURCHASE_REVIEW, CONSIGNMENT_REQUESTED,
];

const unsignedContractStatuses = [CONTRACT_REVIEW, CONTRACT_APPROVED];
const signedContractStatuses = [CONTRACT_SIGNED, AWAITING_HANDOVER, HANDOVER_REVIEW, CONSIGNMENT_ACTIVE];
/** From the customer's choice to consign until the request ends. */
export const CONTRACT_STATUSES = Object.freeze([CONSIGNMENT_REQUESTED, ...unsignedContractStatuses, ...signedContractStatuses]);

/**
 * A running consignment is still open, so the same car cannot be sent in twice.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-069
 */
export const OPEN_SELL_REQUEST_STATUSES = Object.freeze([
  SUBMITTED, ...claimedStatuses, ...unsignedContractStatuses, ...signedContractStatuses,
]);

/** `to: null` keeps the current state. */
const transitions = Object.freeze({
  [SellRequestAction.EDIT]: { from: [SUBMITTED], to: null },
  [SellRequestAction.CLAIM]: { from: [SUBMITTED], to: IN_REVIEW },
  [SellRequestAction.SAVE_REVIEW]: { from: [IN_REVIEW], to: null },
  [SellRequestAction.QUOTE]: { from: [IN_REVIEW, QUOTED], to: QUOTED },
  [SellRequestAction.REJECT]: { from: [IN_REVIEW], to: REJECTED },
  [SellRequestAction.REASSIGN]: { from: claimedStatuses, to: null },
  [SellRequestAction.ACCEPT]: { from: [QUOTED], to: VISIT_SCHEDULED },
  [SellRequestAction.REQUEST_REAPPRAISAL]: { from: [QUOTED], to: IN_REVIEW },
  [SellRequestAction.RESCHEDULE]: { from: [VISIT_SCHEDULED, VISIT_MISSED], to: VISIT_SCHEDULED },
  [SellRequestAction.WITHDRAW]: { from: [SUBMITTED, ...claimedStatuses, ...unsignedContractStatuses], to: WITHDRAWN },
  [SellRequestAction.ARRIVE]: { from: [VISIT_SCHEDULED], to: INSPECTING },
  [SellRequestAction.MISS_VISIT]: { from: [VISIT_SCHEDULED], to: VISIT_MISSED },
  [SellRequestAction.SAVE_INSPECTION]: { from: [INSPECTING], to: null },
  [SellRequestAction.CHANGE_PHOTOS]: { from: [INSPECTING], to: null },
  [SellRequestAction.DELAY_INSPECTION]: { from: [INSPECTING], to: null },
  [SellRequestAction.OFFER]: { from: [INSPECTING, OFFERED, SALE_AGREED], to: OFFERED },
  [SellRequestAction.RETURN_CAR]: { from: [INSPECTING, SALE_AGREED], to: RETURNED },
  [SellRequestAction.SELL]: { from: [OFFERED], to: SALE_AGREED },
  [SellRequestAction.CONSIGN]: { from: [OFFERED], to: CONSIGNMENT_REQUESTED },
  [SellRequestAction.DECLINE_OFFER]: { from: [OFFERED], to: RETURNED },
  [SellRequestAction.CHANGE_SLIPS]: { from: [OFFERED], to: null },
  [SellRequestAction.CANCEL_DECISION]: { from: [SALE_AGREED, CONSIGNMENT_REQUESTED, RETURNED], to: OFFERED },
  [SellRequestAction.SEND_PURCHASE]: { from: [SALE_AGREED], to: PURCHASE_REVIEW },
  [SellRequestAction.APPROVE_PURCHASE]: { from: [PURCHASE_REVIEW], to: PURCHASE_APPROVED },
  [SellRequestAction.REJECT_PURCHASE]: { from: [PURCHASE_REVIEW], to: SALE_AGREED },
  [SellRequestAction.CLAIM_CONTRACT]: { from: [CONSIGNMENT_REQUESTED], to: null },
  [SellRequestAction.REASSIGN_CONTRACT]: { from: CONTRACT_STATUSES, to: null },
  [SellRequestAction.SAVE_CONTRACT]: { from: [CONSIGNMENT_REQUESTED], to: null },
  [SellRequestAction.SUBMIT_CONTRACT]: { from: [CONSIGNMENT_REQUESTED], to: CONTRACT_REVIEW },
  [SellRequestAction.APPROVE_CONTRACT]: { from: [CONTRACT_REVIEW], to: CONTRACT_APPROVED },
  [SellRequestAction.REJECT_CONTRACT]: { from: [CONTRACT_REVIEW], to: CONSIGNMENT_REQUESTED },
  [SellRequestAction.REOPEN_CONTRACT]: { from: [CONTRACT_APPROVED], to: CONSIGNMENT_REQUESTED },
  [SellRequestAction.CHANGE_PAGES]: { from: [CONTRACT_APPROVED], to: null },
  [SellRequestAction.SIGN_CONTRACT]: { from: [CONTRACT_APPROVED], to: CONTRACT_SIGNED },
  // Where the car stays decides the next state; see statusAfterPayment.
  [SellRequestAction.RECORD_PAYMENT]: { from: [CONTRACT_SIGNED], to: null },
  // A record waiting for the Manager has to be sent back before the money can be voided.
  [SellRequestAction.VOID_PAYMENT]: { from: [AWAITING_HANDOVER, CONSIGNMENT_ACTIVE], to: CONTRACT_SIGNED },
  [SellRequestAction.STOP_CONTRACT]: { from: [CONSIGNMENT_REQUESTED, ...unsignedContractStatuses, CONTRACT_SIGNED], to: RETURNED },
  [SellRequestAction.CLAIM_HANDOVER]: { from: [AWAITING_HANDOVER], to: null },
  [SellRequestAction.REASSIGN_HANDOVER]: { from: [AWAITING_HANDOVER, HANDOVER_REVIEW], to: null },
  [SellRequestAction.SAVE_HANDOVER]: { from: [AWAITING_HANDOVER], to: null },
  [SellRequestAction.CHANGE_HANDOVER_FILES]: { from: [AWAITING_HANDOVER], to: null },
  [SellRequestAction.SUBMIT_HANDOVER]: { from: [AWAITING_HANDOVER], to: HANDOVER_REVIEW },
  [SellRequestAction.APPROVE_HANDOVER]: { from: [HANDOVER_REVIEW], to: CONSIGNMENT_ACTIVE },
  [SellRequestAction.REJECT_HANDOVER]: { from: [HANDOVER_REVIEW], to: AWAITING_HANDOVER },
});

const endingActions = [SellRequestAction.WITHDRAW, SellRequestAction.STOP_CONTRACT];

const errors = Object.freeze({
  VALIDATION_ERROR: [422, 'Dữ liệu không hợp lệ. Vui lòng kiểm tra lại.'],
  REASON_REQUIRED: [422, 'Vui lòng nhập lý do.'],
  UNAUTHENTICATED: [401, 'Vui lòng đăng nhập.'],
  FORBIDDEN: [403, 'Bạn không có quyền thực hiện thao tác này.'],
  SELL_REQUEST_NOT_FOUND: [404, 'Không tìm thấy hồ sơ bán xe.'],
  ASSESSMENT_NOT_FOUND: [404, 'Không tìm thấy phiếu tự đánh giá.'],
  ASSESSMENT_NOT_SUBMITTED: [409, 'Vui lòng nộp phiếu tự đánh giá trước khi gửi hồ sơ.'],
  ASSESSMENT_PHOTOS_REQUIRED: [422, 'Phiếu này còn thiếu ảnh bắt buộc.'],
  SELL_REQUEST_ALREADY_OPEN: [409, 'Phiếu này đang có một hồ sơ bán xe chưa kết thúc.'],
  SELL_REQUEST_REFERENCE_CONFLICT: [409, 'Mã gửi đã được dùng cho hồ sơ khác.'],
  SELL_REQUEST_STATE_CONFLICT: [409, 'Hồ sơ đã thay đổi. Vui lòng tải lại.'],
  SELL_REQUEST_ALREADY_CLAIMED: [409, 'Showroom đã tiếp nhận hồ sơ nên không sửa được nữa.'],
  REAPPRAISAL_LIMIT_REACHED: [409, 'Hồ sơ đã dùng hết lượt thẩm định lại. Vui lòng liên hệ showroom.'],
  QUOTE_VERSION_CHANGED: [409, 'Showroom đã cập nhật báo giá. Vui lòng xem lại trước khi đồng ý.'],
  OFFER_VERSION_CHANGED: [409, 'Showroom đã cập nhật giá mua. Vui lòng xem lại trước khi trả lời.'],
  OFFER_EXPIRED: [409, 'Giá mua đã hết hạn giữ. Vui lòng chờ showroom gửi giá mới.'],
  DECISION_SLIP_REQUIRED: [422, 'Cần tải ảnh phiếu khách đã ký trước khi ghi câu trả lời.'],
  VISIT_TIME_MISMATCH: [409, 'Chưa tới thời điểm xác nhận theo lịch hẹn.'],
  SELF_APPROVAL_NOT_ALLOWED: [403, 'Bạn là người lập nên không tự duyệt được. Cần Manager khác duyệt.'],
  CONTRACT_PAGES_REQUIRED: [422, 'Cần tải ảnh bản đã ký trước khi xác nhận.'],
  PAYMENT_AMOUNT_MISMATCH: [422, 'Số tiền không khớp khoản phải nộp trong hợp đồng.'],
  HANDOVER_PHOTOS_REQUIRED: [422, 'Biên bản còn thiếu ảnh bắt buộc.'],
  HANDOVER_MISMATCH: [409, 'Biên bản khác hợp đồng nên chưa duyệt được.'],
  CONTRACT_ALREADY_SIGNED: [409, 'Hợp đồng đã ký. Vui lòng liên hệ showroom.'],
  SELL_REQUEST_LIMIT: [429, 'Bạn đã gửi quá nhiều hồ sơ trong 24 giờ. Vui lòng thử lại sau.'],
  SELL_REQUEST_UNAVAILABLE: [503, 'Tạm thời chưa thể xử lý hồ sơ bán xe. Vui lòng thử lại.'],
});

export const isSellRequestErrorCode = code => Object.hasOwn(errors, code ?? '');

/** `fields` names the inputs that have to be corrected. */
export function sellRequestError(code, fields) {
  const [statusCode, message] = errors[code];
  return Object.assign(new Error(message), { code, statusCode, ...(fields ? { errors: fields } : {}) });
}

export const isOpenStatus = status => OPEN_SELL_REQUEST_STATUSES.includes(status);

/**
 * State after `action`, or a conflict when the current state does not allow it.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-010
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-015
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-027
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-094
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-116
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-118
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-166
 */
export function nextStatus(action, current) {
  const rule = transitions[action];
  if (!rule?.from.includes(current)) {
    if (action === SellRequestAction.EDIT && current !== WITHDRAWN) throw sellRequestError('SELL_REQUEST_ALREADY_CLAIMED');
    const signed = endingActions.includes(action) && signedContractStatuses.includes(current);
    throw sellRequestError(signed ? 'CONTRACT_ALREADY_SIGNED' : 'SELL_REQUEST_STATE_CONFLICT');
  }
  return rule.to ?? current;
}
