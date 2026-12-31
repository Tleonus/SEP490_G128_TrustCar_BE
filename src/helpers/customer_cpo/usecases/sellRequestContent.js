/**
 * @file helpers/customer_cpo/usecases/sellRequestContent.js
 * @description What a sell request holds of the customer's assessment: the contact and wanted
 * price, a copy of the submitted form with its photos, and the system price for staff. Used when
 * a request is sent and when the customer sends a corrected version.
 */

import { isValidVietnamesePhone, normalizePhone } from '../../../utils/validators.js';
import { isMarketPrice } from '../../sell_requests/domain/fieldRules.js';
import { missingPhotoIds, photosRequiredError } from '../domain/photoCatalog.js';

export const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
export const sellError = (code, statusCode, message, errors) => (
  Object.assign(new Error(message), { code, statusCode, ...(errors ? { errors } : {}) })
);
export const unavailable = () => sellError('SELL_REQUEST_UNAVAILABLE', 503, 'Chưa thể tiếp nhận yêu cầu bán. Vui lòng thử lại.');

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-002
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-157
 */
export function readContent({ assessmentId, contactPhone, desiredPriceVnd } = {}) {
  const wrong = [
    ...(isId(assessmentId) ? [] : ['assessmentId']),
    ...(isValidVietnamesePhone(contactPhone) ? [] : ['contactPhone']),
    ...(isMarketPrice(desiredPriceVnd) ? [] : ['desiredPriceVnd']),
  ];
  if (wrong.length > 0) throw sellError('VALIDATION_ERROR', 422, 'Dữ liệu yêu cầu bán không hợp lệ.', wrong);
  return { assessmentId, contactPhone: normalizePhone(contactPhone), desiredPriceVnd };
}

export const sameContent = (a, b) => ['assessmentId', 'contactPhone', 'desiredPriceVnd'].every(field => a[field] === b[field]);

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

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-001
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-038
 */
async function snapshotAssessment(templates, draft) {
  const { templateKey, revision, submittedAt, submission, evidence = [] } = draft;
  if (!isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1 ||
      !isId(submittedAt) || !submission?.assessment || !Array.isArray(submission.evidenceIds)) throw unavailable();
  const submitted = new Set(submission.evidenceIds);
  return structuredClone({
    templateKey, revision, submittedAt, submission, evidence: evidence.filter(({ id }) => submitted.has(id)), ...await describeForm(templates, draft),
  });
}

/** Everything a request copies from a submitted assessment. */
export async function contentOf(draft, { templates, valuations, asOf }) {
  if (draft.status !== 'SUBMITTED') {
    throw sellError('ASSESSMENT_NOT_SUBMITTED', 409, 'Vui lòng nộp phiếu tự đánh giá trước khi gửi yêu cầu bán.');
  }
  const missingPhotos = missingPhotoIds(draft.submission?.answers, draft.evidence);
  if (missingPhotos.length > 0) throw photosRequiredError(missingPhotos);
  return {
    assessmentSnapshot: await snapshotAssessment(templates, draft),
    valuationSnapshot: await referencePrice(valuations, { ownerId: draft.ownerId, assessmentId: draft.id, asOf }),
  };
}
