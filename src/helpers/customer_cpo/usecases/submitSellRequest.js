import { isValidVietnamesePhone, normalizePhone } from '../../../utils/validators.js';
import { SellRequestAction, SellRequestStatus } from '../../sell_requests/domain/status.js';
import { missingPhotoIds, photosRequiredError } from '../domain/photoCatalog.js';

export const MAX_REQUESTS_PER_DAY = 10;
const dayMs = 86400000;

const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const sellError = (code, statusCode, message) => Object.assign(new Error(message), { code, statusCode });
const invalidInput = () => sellError('VALIDATION_ERROR', 422, 'Dữ liệu yêu cầu bán không hợp lệ.');
const unavailable = () => sellError('SELL_REQUEST_UNAVAILABLE', 503, 'Chưa thể tiếp nhận yêu cầu bán. Vui lòng thử lại.');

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
  if (record.input.assessmentId !== input.assessmentId || record.input.contactPhone !== input.contactPhone ||
      record.input.desiredPriceVnd !== input.desiredPriceVnd) {
    throw sellError('SELL_REQUEST_REFERENCE_CONFLICT', 409, 'Tham chiếu gửi đã được dùng cho yêu cầu khác.');
  }
  return { id: record.id, code: record.code, status: record.status, receivedAt: record.receivedAt };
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
  const priceType = attempt.snapshot?.priceType;
  return {
    attemptId: attempt.id, range: { minVnd: range.minVnd, maxVnd: range.maxVnd }, method, asOf, policyVersion,
    ...(isId(priceType) ? { priceType } : {}),
  };
}

/** Labels are kept with the request so staff can still read it after the form changes. */
async function describeForm(templates, draft) {
  try {
    const form = await templates.describe(draft.templateKey, draft.revision);
    return { fields: form?.fields ?? [], criteria: form?.criteria ?? [] };
  } catch {
    return { fields: [], criteria: [] };
  }
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-001 */
async function snapshotAssessment(templates, draft) {
  const { templateKey, revision, submittedAt, submission, evidence = [] } = draft;
  if (!isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1 ||
      !isId(submittedAt) || !submission?.assessment || !Array.isArray(submission.evidenceIds)) throw unavailable();
  const submitted = new Set(submission.evidenceIds);
  return structuredClone({
    templateKey, revision, submittedAt, submission, evidence: evidence.filter(({ id }) => submitted.has(id)), ...await describeForm(templates, draft),
  });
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
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-038
 */
export function createSubmitSellRequest({ drafts, valuations, templates, sellRequests, now = Date.now }) {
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

    const missingPhotos = missingPhotoIds(draft.submission?.answers, draft.evidence);
    if (missingPhotos.length > 0) throw photosRequiredError(missingPhotos);
    const assessmentSnapshot = await snapshotAssessment(templates, draft);
    const asOf = now();
    const since = new Date(asOf - dayMs).toISOString();
    if (await fromStore(() => sellRequests.countSince(ownerId, since)) >= MAX_REQUESTS_PER_DAY) {
      throw sellError('SELL_REQUEST_LIMIT', 429, 'Bạn đã gửi quá nhiều hồ sơ trong 24 giờ. Vui lòng thử lại sau.');
    }
    const receivedAt = new Date(asOf).toISOString();
    const valuationSnapshot = await referencePrice(valuations, { ownerId, assessmentId, asOf });
    const saved = await fromStore(() => sellRequests.createIfAbsent(scope, {
      input, assessmentSnapshot, valuationSnapshot, receivedAt, receivedBy: actor.id,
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
