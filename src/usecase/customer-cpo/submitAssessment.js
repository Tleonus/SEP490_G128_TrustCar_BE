import { PreliminaryAssessmentResult, scoreAssessment } from '../../domain/customer-cpo/assessmentScore.js';
import { QuestionType, validateQuestionAnswer } from '../../domain/inspection/formDefinition.js';

const DRAFT = 'DRAFT';
const SUBMITTED = 'SUBMITTED';
const { IMAGE } = QuestionType;
const isId = (value) => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRevision = (value) => Number.isSafeInteger(value) && value > 0;

function submissionError(code, statusCode, message) {
  return Object.assign(new Error(message), { code, statusCode });
}

const invalidAnswers = () => submissionError('VALIDATION_ERROR', 422, 'Dữ liệu đánh giá không hợp lệ.');
const revisionConflict = () => submissionError('ASSESSMENT_REVISION_CONFLICT', 409, 'Phiên bản không khớp. Vui lòng tải lại hồ sơ.');
const templateUnavailable = () => submissionError('ASSESSMENT_TEMPLATE_NOT_AVAILABLE', 409, 'Chưa có mẫu tự đánh giá phù hợp.');

function ownerOf(actor) {
  if (!isId(actor?.id)) throw submissionError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
  if (!isId(actor.customerId)) throw submissionError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');
  return actor.customerId;
}

function inspectAnswers(template, answers) {
  if (!Array.isArray(template.fields) || template.fields.length === 0) throw templateUnavailable();
  if (Object.prototype.toString.call(answers) !== '[object Object]') throw invalidAnswers();

  const missingFieldIds = [];
  const evidenceIds = new Set();
  const fields = new Set();
  for (const field of template.fields) {
    const id = field?.id;
    if (!isId(id) || fields.has(id) || typeof field.required !== 'boolean' ||
        validateQuestionAnswer(field, null) !== null) throw templateUnavailable();
    fields.add(id);

    const value = Object.hasOwn(answers, id) ? answers[id] : null;
    if (value === null) {
      if (field.required) missingFieldIds.push(id);
      continue;
    }

    if (field.type === IMAGE) {
      if (!Array.isArray(value) || value.length > field.config.maxCount ||
          !Array.from(value).every(isId) || new Set(value).size !== value.length) throw invalidAnswers();
      if ((field.required || value.length > 0) && value.length < Math.max(field.config.minCount, field.required ? 1 : 0)) {
        missingFieldIds.push(id);
      }
      for (const ref of value) evidenceIds.add(ref);
    } else if (value === undefined || validateQuestionAnswer(field, value) !== null) {
      throw invalidAnswers();
    }
  }
  if (Object.keys(answers).some(id => !fields.has(id))) throw invalidAnswers();
  return { missingFieldIds, evidenceIds: [...evidenceIds] };
}

/**
 * Reuses the draft reader, revision reader and conditional writer from T002.
 * The internal scoring port resolves showroom policy and criterion outcomes
 * from saved answers. Evidence ownership is verified before calling it.
 */
export function createSubmitAssessment({ templates, drafts, evidence, scoring, now = () => new Date() }) {
  /**
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-002
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-003
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-004
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-020
   */
  return async function submitAssessment(actor, command) {
    const ownerId = ownerOf(actor);
    const { draftId, revision } = command ?? {};
    if (!isId(draftId)) throw invalidAnswers();

    const current = await drafts.findByOwner(draftId, ownerId);
    if (current?.id !== draftId || current.ownerId !== ownerId) {
      throw submissionError('ASSESSMENT_DRAFT_NOT_FOUND', 404, 'Không tìm thấy bản nháp.');
    }
    if (current.status !== DRAFT) throw submissionError('ASSESSMENT_DRAFT_LOCKED', 409, 'Bản nháp đã được nộp.');
    if (!isRevision(revision)) throw invalidAnswers();
    if (current.revision !== revision || !isRevision(current.version)) throw revisionConflict();
    const { templateKey } = current;
    if (!isId(templateKey)) throw templateUnavailable();

    const template = await templates.findRevision(templateKey, revision);
    if (template?.templateKey !== templateKey || template.revision !== revision) throw templateUnavailable();

    const { missingFieldIds, evidenceIds } = inspectAnswers(template, current.answers);
    const answers = structuredClone(current.answers);
    for (const evidenceId of evidenceIds) {
      if (await evidence.belongsToDraft({ draftId, ownerId, evidenceId }) !== true) {
        throw submissionError('ASSESSMENT_EVIDENCE_NOT_FOUND', 404, 'Không tìm thấy bằng chứng phù hợp với hồ sơ.');
      }
    }

    const input = await scoring.prepare({ template, answers: structuredClone(answers), verifiedEvidenceIds: [...evidenceIds] });
    const assessment = scoreAssessment({ template, policy: input?.policy, results: input?.results });
    if (missingFieldIds.length > 0) {
      if (assessment.status === PreliminaryAssessmentResult.ELIGIBLE) {
        assessment.status = PreliminaryAssessmentResult.NEEDS_INFORMATION;
      }
      assessment.reasons.push('REQUIRED_FIELDS_UNVERIFIED');
    }

    const submittedAt = now().toISOString();
    const changes = {
      status: SUBMITTED,
      submittedAt,
      submittedBy: actor.id,
      submission: { answers, evidenceIds, policyVersion: input?.policy?.version ?? null, assessment, missingFieldIds },
    };
    const saved = await drafts.updateIfCurrent({
      id: draftId, ownerId, status: DRAFT, templateKey, revision, version: current.version,
    }, changes);
    if (!saved) throw submissionError('ASSESSMENT_DRAFT_CONFLICT', 409, 'Hồ sơ đã thay đổi. Vui lòng tải lại.');
    return { id: draftId, status: SUBMITTED, templateKey, revision, submittedAt, assessment, missingFieldIds };
  };
}
