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
});

export const SellRequestAction = Object.freeze({
  SUBMIT: 'SUBMIT',
  CLAIM: 'CLAIM',
  SAVE_REVIEW: 'SAVE_REVIEW',
  QUOTE: 'QUOTE',
  REJECT: 'REJECT',
  REASSIGN: 'REASSIGN',
  ACCEPT: 'ACCEPT',
  RESCHEDULE: 'RESCHEDULE',
  WITHDRAW: 'WITHDRAW',
});

const { SUBMITTED, IN_REVIEW, QUOTED, VISIT_SCHEDULED, REJECTED, WITHDRAWN } = SellRequestStatus;

export const OPEN_SELL_REQUEST_STATUSES = Object.freeze([SUBMITTED, IN_REVIEW, QUOTED, VISIT_SCHEDULED]);

/** `to: null` keeps the current state. */
const transitions = Object.freeze({
  [SellRequestAction.CLAIM]: { from: [SUBMITTED], to: IN_REVIEW },
  [SellRequestAction.SAVE_REVIEW]: { from: [IN_REVIEW], to: null },
  [SellRequestAction.QUOTE]: { from: [IN_REVIEW, QUOTED], to: QUOTED },
  [SellRequestAction.REJECT]: { from: [IN_REVIEW], to: REJECTED },
  [SellRequestAction.REASSIGN]: { from: [IN_REVIEW, QUOTED, VISIT_SCHEDULED], to: null },
  [SellRequestAction.ACCEPT]: { from: [QUOTED], to: VISIT_SCHEDULED },
  [SellRequestAction.RESCHEDULE]: { from: [VISIT_SCHEDULED], to: null },
  [SellRequestAction.WITHDRAW]: { from: OPEN_SELL_REQUEST_STATUSES, to: WITHDRAWN },
});

const errors = Object.freeze({
  VALIDATION_ERROR: [422, 'Dữ liệu không hợp lệ. Vui lòng kiểm tra lại.'],
  REASON_REQUIRED: [422, 'Vui lòng nhập lý do từ chối.'],
  UNAUTHENTICATED: [401, 'Vui lòng đăng nhập.'],
  FORBIDDEN: [403, 'Bạn không có quyền thực hiện thao tác này.'],
  SELL_REQUEST_NOT_FOUND: [404, 'Không tìm thấy hồ sơ bán xe.'],
  ASSESSMENT_NOT_FOUND: [404, 'Không tìm thấy phiếu tự đánh giá.'],
  ASSESSMENT_NOT_SUBMITTED: [409, 'Vui lòng nộp phiếu tự đánh giá trước khi gửi hồ sơ.'],
  ASSESSMENT_PHOTOS_REQUIRED: [422, 'Phiếu này còn thiếu ảnh bắt buộc.'],
  SELL_REQUEST_ALREADY_OPEN: [409, 'Phiếu này đang có một hồ sơ bán xe chưa kết thúc.'],
  SELL_REQUEST_REFERENCE_CONFLICT: [409, 'Mã gửi đã được dùng cho hồ sơ khác.'],
  SELL_REQUEST_STATE_CONFLICT: [409, 'Hồ sơ đã thay đổi. Vui lòng tải lại.'],
  QUOTE_VERSION_CHANGED: [409, 'Showroom đã cập nhật báo giá. Vui lòng xem lại trước khi đồng ý.'],
  SELL_REQUEST_LIMIT: [429, 'Bạn đã gửi quá nhiều hồ sơ trong 24 giờ. Vui lòng thử lại sau.'],
  SELL_REQUEST_UNAVAILABLE: [503, 'Tạm thời chưa thể xử lý hồ sơ bán xe. Vui lòng thử lại.'],
});

export const isSellRequestErrorCode = code => Object.hasOwn(errors, code ?? '');

export function sellRequestError(code) {
  const [statusCode, message] = errors[code];
  return Object.assign(new Error(message), { code, statusCode });
}

export const isOpenStatus = status => OPEN_SELL_REQUEST_STATUSES.includes(status);

/**
 * State after `action`, or a conflict when the current state does not allow it.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-010
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-015
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-027
 */
export function nextStatus(action, current) {
  const rule = transitions[action];
  if (!rule?.from.includes(current)) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
  return rule.to ?? current;
}
