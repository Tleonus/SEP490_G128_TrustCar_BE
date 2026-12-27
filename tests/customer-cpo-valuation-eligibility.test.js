import { describe, expect, jest, test } from '@jest/globals';
import { PreliminaryAssessmentResult } from '../src/helpers/customer_cpo/domain/assessmentScore.js';
import { QuestionType } from '../src/helpers/inspections/domain/formDefinition.js';
import { createCheckValuationEligibility } from '../src/helpers/customer_cpo/usecases/checkValuationEligibility.js';

const { ELIGIBLE, INELIGIBLE, NEEDS_INFORMATION } = PreliminaryAssessmentResult;
const actor = { id: 'user-1', customerId: 'customer-1' };
const assessmentId = 'assessment-1';
const record = {
  id: assessmentId, ownerId: actor.customerId, status: 'SUBMITTED', templateKey: 'GASOLINE', revision: 3,
  submission: {
    assessment: { status: ELIGIBLE },
    answers: { mileage: 0, originalPhotos: ['photo-1'], internalNote: 'không dùng cho định giá' },
    evidenceIds: ['photo-1'],
  },
};
const policy = {
  templateKey: record.templateKey,
  revision: record.revision,
  allowedAssessmentStatuses: [ELIGIBLE],
  fields: [
    { id: 'mileage', type: QuestionType.NUMBER, required: true, config: { min: 0, integer: true }, reuseFrom: 'mileage' },
    { id: 'region', type: QuestionType.TEXT, required: true, config: { maxLength: 40 } },
    { id: 'photos', type: QuestionType.IMAGE, required: true, config: { minCount: 1, maxCount: 3 }, reuseFrom: 'originalPhotos' },
  ],
};

function fixture(assessment = record, activePolicy = policy) {
  const drafts = { findByOwner: jest.fn(async () => structuredClone(assessment)) };
  const policies = { findApprovedForRevision: jest.fn(async () => structuredClone(activePolicy)) };
  const evidence = { belongsToDraft: jest.fn(async ({ draftId, ownerId, evidenceId }) => (
    draftId === assessmentId && ownerId === actor.customerId && ['photo-1', 'photo-2'].includes(evidenceId)
  )) };
  return { drafts, policies, evidence, check: createCheckValuationEligibility({ drafts, policies, evidence }) };
}

describe('Customer CPO valuation eligibility', () => {
  test('uses the submitted revision and returns only policy-approved reusable data and the remaining fields', async () => {
    const { check, policies, evidence } = fixture();
    await expect(check(actor, { assessmentId, revision: 4 })).resolves.toEqual({
      eligible: false, reason: 'VALUATION_INPUT_REQUIRED', answers: { mileage: 0, photos: ['photo-1'] },
      missingFieldIds: ['region'], reusedFieldIds: ['mileage', 'photos'],
    });
    expect(policies.findApprovedForRevision).toHaveBeenCalledWith('GASOLINE', 3);
    expect(evidence.belongsToDraft).toHaveBeenCalledWith({ draftId: assessmentId, ownerId: actor.customerId, evidenceId: 'photo-1' });
  });

  test('allows new valid information to replace reusable answers and verifies new evidence', async () => {
    const { check, evidence } = fixture();
    const answers = { mileage: 10000, region: 'Hà Nội', photos: ['photo-2'] };
    await expect(check(actor, { assessmentId, answers })).resolves.toEqual({
      eligible: true, reason: null, answers, missingFieldIds: [], reusedFieldIds: [],
    });
    expect(evidence.belongsToDraft).toHaveBeenCalledTimes(1);
    expect(evidence.belongsToDraft).toHaveBeenCalledWith({ draftId: assessmentId, ownerId: actor.customerId, evidenceId: 'photo-2' });
  });

  test('explicitly clearing a value does not silently reuse the old value', async () => {
    const { check } = fixture();
    await expect(check(actor, { assessmentId, answers: { mileage: null, region: 'Hà Nội' } })).resolves.toMatchObject({
      eligible: false, reason: 'VALUATION_INPUT_REQUIRED', missingFieldIds: ['mileage'], reusedFieldIds: ['photos'],
    });
  });

  test('requires replacement data when stored answers no longer meet the current valuation rules', async () => {
    const changed = { ...record, submission: { ...record.submission,
      answers: { mileage: '9000', originalPhotos: ['photo-1', 'other-photo'] } } };
    const { check, evidence } = fixture(changed);
    evidence.belongsToDraft.mockResolvedValue(false);
    await expect(check(actor, { assessmentId, answers: { region: 'Hà Nội' } })).resolves.toEqual({
      eligible: false, reason: 'VALUATION_INPUT_REQUIRED', answers: { region: 'Hà Nội' },
      missingFieldIds: ['mileage', 'photos'], reusedFieldIds: [],
    });
    expect(evidence.belongsToDraft).toHaveBeenCalledTimes(1);
  });

  test('does not reuse fields unless the approved policy maps them explicitly', async () => {
    const fields = policy.fields.map(({ reuseFrom: _reuse, ...field }) => field);
    const { check, evidence } = fixture(record, { ...policy, fields });
    await expect(check(actor, { assessmentId })).resolves.toMatchObject({
      eligible: false, answers: {}, missingFieldIds: ['mileage', 'region', 'photos'], reusedFieldIds: [],
    });
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
  });

  test('does not open valuation for a draft or treat an absent result as eligible', async () => {
    const openDraft = fixture({ ...record, status: 'DRAFT' });
    const absentResult = fixture({ ...record, submission: {} });
    await expect(openDraft.check(actor, { assessmentId })).resolves.toMatchObject({
      eligible: false, reason: 'ASSESSMENT_NOT_SUBMITTED', answers: {},
    });
    await expect(absentResult.check(actor, { assessmentId })).resolves.toMatchObject({
      eligible: false, reason: 'ASSESSMENT_RESULT_UNAVAILABLE', answers: {},
    });
    expect(openDraft.policies.findApprovedForRevision).not.toHaveBeenCalled();
    expect(absentResult.policies.findApprovedForRevision).not.toHaveBeenCalled();
  });

  test.each([
    null,
    { ...policy, revision: 4 },
    { ...policy, allowedAssessmentStatuses: ['APPROVED_CPO'] },
    { ...policy, fields: [policy.fields[0], policy.fields[0]] },
  ].map(activePolicy => [activePolicy]))('fails closed for unavailable or incompatible valuation policy', async (activePolicy) => {
    const { check, evidence } = fixture(record, activePolicy);
    await expect(check(actor, { assessmentId })).resolves.toMatchObject({
      eligible: false, reason: 'VALUATION_POLICY_UNAVAILABLE', answers: {},
    });
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
  });

  test('uses the allowed statuses from showroom policy instead of a fixed CPO result', async () => {
    const ineligible = { ...record, submission: { ...record.submission, assessment: { status: INELIGIBLE } } };
    const denied = fixture(ineligible);
    const allowed = fixture(ineligible, { ...policy, allowedAssessmentStatuses: [INELIGIBLE, NEEDS_INFORMATION] });
    await expect(denied.check(actor, { assessmentId, status: ELIGIBLE })).resolves.toMatchObject({
      eligible: false, reason: 'ASSESSMENT_STATUS_NOT_ALLOWED', answers: {},
    });
    expect(denied.evidence.belongsToDraft).not.toHaveBeenCalled();
    await expect(allowed.check(actor, { assessmentId, answers: { region: 'Hà Nội' } })).resolves.toMatchObject({ eligible: true });
  });

  test('lists a photo requirement that is only partly satisfied', async () => {
    const fields = policy.fields.map(field => field.id === 'photos'
      ? { ...field, config: { minCount: 2, maxCount: 3 } } : field);
    const { check } = fixture(record, { ...policy, fields });
    await expect(check(actor, { assessmentId, answers: { region: 'Hà Nội' } })).resolves.toMatchObject({
      eligible: false, missingFieldIds: ['photos'], answers: { photos: ['photo-1'] },
    });
  });

  test.each([
    [{ mileage: '9000' }, 'answers.mileage'],
    [{ region: '' }, 'answers.region'],
    [{ photos: ['photo-1', 'photo-1'] }, 'answers.photos'],
    [{ internalNote: 'x' }, 'answers'],
  ])('rejects invalid or undeclared inputs', async (answers, field) => {
    const { check } = fixture();
    await expect(check(actor, { assessmentId, answers })).rejects.toMatchObject({
      statusCode: 422, code: 'VALIDATION_ERROR', errors: [{ field }],
    });
  });

  test('rejects supplemental evidence that is outside the assessment scope', async () => {
    const { check } = fixture();
    await expect(check(actor, { assessmentId, answers: { photos: ['foreign-ref'] } })).rejects.toMatchObject({
      statusCode: 404, code: 'ASSESSMENT_EVIDENCE_NOT_FOUND', message: 'Không tìm thấy bằng chứng phù hợp với hồ sơ.',
    });
  });

  test.each([[null, 401, 'UNAUTHENTICATED'], [{ id: 'staff-1' }, 403, 'FORBIDDEN']])(
    'rejects an unauthorized caller before reading assessment data', async (caller, statusCode, code) => {
      const { check, drafts, policies, evidence } = fixture();
      await expect(check(caller, { assessmentId })).rejects.toMatchObject({ statusCode, code });
      expect(drafts.findByOwner).not.toHaveBeenCalled();
      expect(policies.findApprovedForRevision).not.toHaveBeenCalled();
      expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    },
  );

  test('conceals a foreign assessment even if the reader hands back a mismatched record', async () => {
    const { check, drafts, policies, evidence } = fixture(null);
    const other = { id: 'user-2', customerId: 'customer-2' };
    const error = { statusCode: 404, code: 'ASSESSMENT_NOT_FOUND', message: 'Không tìm thấy hồ sơ tự đánh giá.' };
    await expect(check(other, { assessmentId })).rejects.toMatchObject(error);
    drafts.findByOwner.mockResolvedValueOnce(record);
    await expect(check(other, { assessmentId })).rejects.toMatchObject(error);
    expect(policies.findApprovedForRevision).not.toHaveBeenCalled();
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
  });
});
