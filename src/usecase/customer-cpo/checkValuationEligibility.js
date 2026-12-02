import { PreliminaryAssessmentResult } from '../../domain/customer-cpo/assessmentScore.js';
import { QuestionType, validateQuestionAnswer } from '../../domain/inspection/formDefinition.js';

const { IMAGE } = QuestionType;
const assessmentStatuses = new Set(Object.values(PreliminaryAssessmentResult));
const isId = (value) => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRecord = (value) => Object.prototype.toString.call(value) === '[object Object]';

function eligibilityError(code, statusCode, message, field) {
  const error = Object.assign(new Error(message), { code, statusCode });
  if (field) error.errors = [{ field, message }];
  return error;
}

const invalidInput = (field) => eligibilityError('VALIDATION_ERROR', 422, 'Dữ liệu định giá không hợp lệ.', field);
const blocked = (reason) => ({ eligible: false, reason, answers: {}, missingFieldIds: [], reusedFieldIds: [] });

function policyFields(policy, templateKey, revision) {
  if (policy?.templateKey !== templateKey || policy.revision !== revision ||
      !Array.isArray(policy.allowedAssessmentStatuses) ||
      !Array.from(policy.allowedAssessmentStatuses).every(status => assessmentStatuses.has(status)) ||
      !Array.isArray(policy.fields)) return null;

  const byId = new Map();
  for (const field of policy.fields) {
    if (!isId(field?.id) || byId.has(field.id) || typeof field.required !== 'boolean' ||
        (field.reuseFrom !== undefined && !isId(field.reuseFrom)) ||
        validateQuestionAnswer(field, null) !== null) return null;
    byId.set(field.id, field);
  }
  return byId;
}

async function prepareImages(field, value, fromSubmission, snapshotEvidence, ownsEvidence) {
  if (!Array.isArray(value) || value.length > field.config.maxCount ||
      !Array.from(value).every(isId) || new Set(value).size !== value.length) {
    if (fromSubmission) return [];
    throw invalidInput(`answers.${field.id}`);
  }

  const verified = [];
  for (const evidenceId of value) {
    if (fromSubmission && !snapshotEvidence.has(evidenceId)) continue;
    if (await ownsEvidence(evidenceId) === true) verified.push(evidenceId);
    else if (!fromSubmission) {
      throw eligibilityError('ASSESSMENT_EVIDENCE_NOT_FOUND', 404, 'Không tìm thấy bằng chứng phù hợp với hồ sơ.');
    }
  }
  return verified;
}

async function prepareInputs(fields, supplied, snapshot, ownsEvidence) {
  const original = isRecord(snapshot.answers) ? snapshot.answers : {};
  const snapshotEvidence = new Set(Array.isArray(snapshot.evidenceIds) ? snapshot.evidenceIds : []);
  const answers = new Map();
  const missingFieldIds = [];
  const reusedFieldIds = [];

  for (const field of fields.values()) {
    const { id, type, required, reuseFrom, config } = field;
    const provided = Object.hasOwn(supplied, id);
    const reusable = !provided && reuseFrom !== undefined && Object.hasOwn(original, reuseFrom);
    let value = provided ? supplied[id] : reusable ? original[reuseFrom] : null;

    if (type === IMAGE && value !== null) {
      value = await prepareImages(field, value, !provided, snapshotEvidence, ownsEvidence);
      if ((required || value.length > 0) && value.length < Math.max(config.minCount, required ? 1 : 0)) {
        missingFieldIds.push(id);
      }
      if (value.length === 0) value = null;
    } else {
      if (value === undefined || validateQuestionAnswer(field, value) !== null) {
        if (provided) throw invalidInput(`answers.${id}`);
        value = null;
      }
      if (required && value === null) missingFieldIds.push(id);
    }

    if (value !== null) {
      answers.set(id, value);
      if (reusable) reusedFieldIds.push(id);
    }
  }

  const eligible = missingFieldIds.length === 0;
  return { eligible, reason: eligible ? null : 'VALUATION_INPUT_REQUIRED', answers: Object.fromEntries(answers),
    missingFieldIds, reusedFieldIds };
}

/**
 * Reads the customer's submitted assessment and the active approved policy for
 * its revision. The evidence port verifies refs linked to that customer and assessment.
 */
export function createCheckValuationEligibility({ drafts, policies, evidence }) {
  /**
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-005
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-006
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
   */
  return async function checkValuationEligibility(actor, command) {
    if (!isId(actor?.id)) throw eligibilityError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
    const ownerId = actor.customerId;
    if (!isId(ownerId)) throw eligibilityError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');
    const { assessmentId, answers = {} } = command ?? {};
    if (!isId(assessmentId)) throw invalidInput('assessmentId');

    const record = await drafts.findByOwner(assessmentId, ownerId);
    if (record?.id !== assessmentId || record.ownerId !== ownerId) {
      throw eligibilityError('ASSESSMENT_NOT_FOUND', 404, 'Không tìm thấy hồ sơ tự đánh giá.');
    }
    if (record.status !== 'SUBMITTED') return blocked('ASSESSMENT_NOT_SUBMITTED');
    const { templateKey, revision, submission } = record;
    const status = submission?.assessment?.status;
    if (!assessmentStatuses.has(status)) return blocked('ASSESSMENT_RESULT_UNAVAILABLE');
    if (!isId(templateKey) || !Number.isSafeInteger(revision) || revision < 1) return blocked('VALUATION_POLICY_UNAVAILABLE');

    const policy = await policies.findApprovedForRevision(templateKey, revision);
    const fields = policyFields(policy, templateKey, revision);
    if (!fields) return blocked('VALUATION_POLICY_UNAVAILABLE');
    if (!policy.allowedAssessmentStatuses.includes(status)) return blocked('ASSESSMENT_STATUS_NOT_ALLOWED');
    if (!isRecord(answers) || Object.keys(answers).some(id => !fields.has(id))) throw invalidInput('answers');

    return prepareInputs(fields, answers, submission, evidenceId => (
      evidence.belongsToDraft({ draftId: assessmentId, ownerId, evidenceId })
    ));
  };
}
