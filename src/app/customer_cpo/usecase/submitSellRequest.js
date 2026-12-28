import { isValidVietnamesePhone, normalizePhone } from '../../../utils/validators.js';

const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const sellError = (code, statusCode, message) => Object.assign(new Error(message), { code, statusCode });
const invalidInput = () => sellError('VALIDATION_ERROR', 422, 'Dữ liệu yêu cầu bán không hợp lệ.');
const unavailable = () => sellError('SELL_REQUEST_UNAVAILABLE', 503, 'Chưa thể tiếp nhận yêu cầu bán. Vui lòng thử lại.');

async function fromStore(operation) {
  try {
    return await operation();
  } catch {
    throw unavailable();
  }
}

function receiptFor(record, scope, input) {
  if (record?.ownerId !== scope.ownerId || record.requestRef !== scope.requestRef ||
      !isId(record.id) || !isId(record.receivedAt) || !record.input) throw unavailable();
  if (record.input.assessmentId !== input.assessmentId || record.input.contactPhone !== input.contactPhone ||
      record.input.desiredPriceVnd !== input.desiredPriceVnd) {
    throw sellError('SELL_REQUEST_REFERENCE_CONFLICT', 409, 'Tham chiếu gửi đã được dùng cho yêu cầu khác.');
  }
  return { id: record.id, status: 'RECEIVED', receivedAt: record.receivedAt };
}

async function referencePrice(valuations, scope) {
  let attempt;
  try {
    attempt = await valuations.findLatestEstimated(scope);
  } catch {
    return null;
  }
  const pricing = attempt?.result?.pricing;
  if (!isId(attempt?.id) || attempt.ownerId !== scope.ownerId || attempt.assessmentId !== scope.assessmentId ||
      pricing?.status !== 'ESTIMATED' || !Number.isSafeInteger(pricing.asOf) || pricing.asOf < 0 ||
      pricing.asOf > scope.asOf) return null;
  const { range, method, asOf, policyVersion } = pricing;
  if (!Number.isSafeInteger(range?.minVnd) || range.minVnd < 0 ||
      !Number.isSafeInteger(range.maxVnd) || range.maxVnd < range.minVnd ||
      !isId(method) || !isId(policyVersion)) return null;
  return { attemptId: attempt.id, range: { minVnd: range.minVnd, maxVnd: range.maxVnd }, method, asOf, policyVersion };
}

/**
 * drafts returns T003's submitted record. valuations returns the latest saved
 * T006 estimate within the requested owner, assessment and time, if available.
 * sellRequests.find and createIfAbsent use the same ownerId/requestRef key.
 * createIfAbsent atomically returns the original record on a key collision.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-011
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-012
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 */
export function createSubmitSellRequest({ drafts, valuations, sellRequests, now = Date.now }) {
  return async function submitSellRequest(actor, command) {
    if (!isId(actor?.id)) throw sellError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
    const ownerId = actor.customerId;
    if (!isId(ownerId)) throw sellError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');

    const { assessmentId, requestRef, contactPhone, desiredPriceVnd = null } = command ?? {};
    if (!isId(assessmentId) || !isId(requestRef) || !isValidVietnamesePhone(contactPhone) ||
        (desiredPriceVnd !== null && (!Number.isSafeInteger(desiredPriceVnd) || desiredPriceVnd <= 0))) {
      throw invalidInput();
    }
    const input = { assessmentId, contactPhone: normalizePhone(contactPhone), desiredPriceVnd };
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

    const { templateKey, revision, submittedAt, submission } = draft;
    if (!isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1 ||
        !isId(submittedAt) || !submission?.assessment || !Array.isArray(submission.evidenceIds)) throw unavailable();
    const assessmentSnapshot = structuredClone({ templateKey, revision, submittedAt, submission });
    const asOf = now();
    const receivedAt = new Date(asOf).toISOString();
    const valuationSnapshot = await referencePrice(valuations, { ownerId, assessmentId, asOf });
    const saved = await fromStore(() => sellRequests.createIfAbsent(scope, {
      input, assessmentSnapshot, valuationSnapshot, receivedAt, receivedBy: actor.id,
    }));
    return receiptFor(saved, scope, input);
  };
}
