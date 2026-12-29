import { SellRequestAction, sellRequestError, SellRequestStatus } from '../../sell_requests/domain/status.js';
import { findReviewDueAt } from '../../sell_requests/domain/reviewDeadline.js';
import { contentOf, isId, readContent, sameContent, sellError, unavailable } from './sellRequestContent.js';

export const MAX_REQUESTS_PER_DAY = 10;
const dayMs = 86400000;

async function fromStore(operation) {
  try {
    return await operation();
  } catch (error) {
    if (error?.code === 'SELL_REQUEST_ALREADY_OPEN') throw error;
    throw unavailable();
  }
}

function receiptFor(record, scope, input) {
  if (record?.ownerId !== scope.ownerId || record.requestRef !== scope.requestRef ||
      !isId(record.id) || !isId(record.code) || !isId(record.receivedAt) || !record.input) throw unavailable();
  // The customer may have corrected the request since; the reference belongs to what was sent first.
  if (!sameContent(record.firstInput ?? record.input, input)) {
    throw sellError('SELL_REQUEST_REFERENCE_CONFLICT', 409, 'Tham chiếu gửi đã được dùng cho yêu cầu khác.');
  }
  return { id: record.id, code: record.code, status: record.status, receivedAt: record.receivedAt };
}

/**
 * drafts returns T003's submitted record. valuations returns the latest saved
 * T006 estimate within the requested owner, assessment and time, if available.
 * sellRequests.find and createIfAbsent use the same ownerId/requestRef key.
 * createIfAbsent atomically returns the original record on a key collision, and refuses a
 * second open request for the same assessment.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-011
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-012
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-001
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-002
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-003
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-004
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-005
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-006
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-157
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-168
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-169
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-180
 */
export function createSubmitSellRequest({ drafts, valuations, templates, sellRequests, businessHours, now = Date.now }) {
  return async function submitSellRequest(actor, command) {
    if (!isId(actor?.id)) throw sellError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
    const ownerId = actor.customerId;
    if (!isId(ownerId)) throw sellError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');

    const { requestRef } = command ?? {};
    const input = readContent(command);
    if (!isId(requestRef)) throw sellError('VALIDATION_ERROR', 422, 'Dữ liệu yêu cầu bán không hợp lệ.');
    const { assessmentId } = input;
    const scope = { ownerId, requestRef };
    const draft = await fromStore(() => drafts.findByOwner(assessmentId, ownerId));
    if (draft?.id !== assessmentId || draft.ownerId !== ownerId) {
      throw sellError('ASSESSMENT_NOT_FOUND', 404, 'Không tìm thấy hồ sơ tự đánh giá.');
    }
    if (draft.status !== 'SUBMITTED') {
      throw sellError('ASSESSMENT_NOT_SUBMITTED', 409, 'Vui lòng nộp phiếu tự đánh giá trước khi gửi yêu cầu bán.');
    }

    const prior = await fromStore(() => sellRequests.find(scope));
    if (prior) return receiptFor(prior, scope, input);

    // A corrected copy only ever replaces the request it was made from.
    if (draft.revisionOf) throw sellError('SELL_REQUEST_REFERENCE_CONFLICT', 409, 'Bản sửa chỉ dùng cho hồ sơ đang sửa.');

    // The unique index covers the current assessment; this covers the one a corrected request started from.
    if ((await fromStore(() => sellRequests.findOpenByAssessments(ownerId, [assessmentId]))).length > 0) {
      // The same submission may have been stored since the check above.
      const stored = await fromStore(() => sellRequests.find(scope));
      if (stored) return receiptFor(stored, scope, input);
      throw sellRequestError('SELL_REQUEST_ALREADY_OPEN');
    }

    const asOf = now();
    const content = await contentOf(draft, { templates, valuations, asOf });
    const since = new Date(asOf - dayMs).toISOString();
    if (await fromStore(() => sellRequests.countSince(ownerId, since)) >= MAX_REQUESTS_PER_DAY) {
      throw sellError('SELL_REQUEST_LIMIT', 429, 'Bạn đã gửi quá nhiều hồ sơ trong 24 giờ. Vui lòng thử lại sau.');
    }
    const receivedAt = new Date(asOf).toISOString();
    const reviewDueAt = await findReviewDueAt(asOf, businessHours);
    const saved = await fromStore(() => sellRequests.createIfAbsent(scope, {
      input, ...content, reviewDueAt, reappraisals: [], receivedAt, receivedBy: actor.id,
      status: SellRequestStatus.SUBMITTED, updatedAt: receivedAt, assignee: null, draft: null, quotes: [],
      visit: null, closedReason: null,
      history: [{
        at: receivedAt, action: SellRequestAction.SUBMIT, actorId: actor.id, actorName: null, actorRole: 'CUSTOMER',
        from: null, to: SellRequestStatus.SUBMITTED, reason: null, detail: null,
      }],
    }));
    return receiptFor(saved, scope, input);
  };
}
