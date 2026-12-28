import { QuestionType, validateQuestionAnswer } from '../../inspections/domain/formDefinition.js';
import { applicableFields, withoutOtherTypes } from '../domain/formCatalog.js';
import { withoutRetiredPhotos } from '../domain/photoCatalog.js';

const DRAFT = 'DRAFT';
const { IMAGE } = QuestionType;

const isId = (value) => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRevision = (value) => Number.isSafeInteger(value) && value > 0;
const isRecord = (value) => value != null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

function draftError(code, statusCode, message, field) {
  const error = Object.assign(new Error(message), { code, statusCode });
  if (field) error.errors = [{ field, message }];
  return error;
}

const invalidInput = (field) => draftError('VALIDATION_ERROR', 422, 'Dữ liệu bản nháp không hợp lệ.', field);
const revisionConflict = () => draftError('ASSESSMENT_REVISION_CONFLICT', 409, 'Phiên bản không khớp. Vui lòng tải lại hồ sơ.');
const templateUnavailable = () => draftError('ASSESSMENT_TEMPLATE_NOT_AVAILABLE', 409, 'Chưa có mẫu tự đánh giá phù hợp.');

function requireOwner(actor) {
  if (!isId(actor?.id)) throw draftError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
  if (!isId(actor.customerId)) throw draftError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');
  return actor.customerId;
}

function getFields(template) {
  if (!Array.isArray(template.fields) || template.fields.length === 0) throw templateUnavailable();

  const fields = new Map();
  for (const field of template.fields) {
    if (!isId(field?.id) || fields.has(field.id) || typeof field.required !== 'boolean' ||
        validateQuestionAnswer(field, null) !== null) throw templateUnavailable();
    fields.set(field.id, field);
  }
  return fields;
}

function mergeAnswers(savedAnswers, patch, fields) {
  const answers = new Map(Object.entries(savedAnswers));
  for (const [id, value] of Object.entries(patch)) {
    if (!fields.has(id)) throw invalidInput('answers');
    if (value === null) answers.delete(id);
    else answers.set(id, value);
  }
  return answers;
}

function readEvidenceIds(value, field) {
  if (!Array.isArray(value) || value.length > field.config.maxCount ||
      !Array.from(value).every(isId) || new Set(value).size !== value.length) {
    throw invalidInput(`answers.${field.id}`);
  }
  return [...value];
}

async function prepareAnswers(merged, fields, ownsEvidence) {
  const answers = new Map();
  const missingFieldIds = [];
  const evidenceFields = new Map();
  for (const [id, value] of merged) {
    const field = fields.get(id);
    if (!field) throw invalidInput('answers');
    if (field.type !== IMAGE) {
      if (value === undefined || validateQuestionAnswer(field, value) !== null) throw invalidInput(`answers.${id}`);
      if (value != null) answers.set(id, value);
      continue;
    }
    const ids = readEvidenceIds(value, field);
    if (ids.length > 0) answers.set(id, ids);
    for (const evidenceId of ids) {
      if (evidenceFields.has(evidenceId)) throw invalidInput(`answers.${id}`);
      evidenceFields.set(evidenceId, id);
    }
  }

  for (const [evidenceId, fieldId] of evidenceFields) {
    if (!await ownsEvidence(evidenceId, fieldId)) {
      throw draftError('ASSESSMENT_EVIDENCE_NOT_FOUND', 404, 'Không tìm thấy bằng chứng phù hợp với hồ sơ.');
    }
  }
  for (const { id, type, required, config } of applicableFields([...fields.values()], Object.fromEntries(answers))) {
    const count = type === IMAGE ? (answers.get(id)?.length ?? 0) : 0;
    const missing = type === IMAGE
      ? (required || count > 0) && count < Math.max(config.minCount, required ? 1 : 0)
      : required && !answers.has(id);
    if (missing) missingFieldIds.push(id);
  }
  return { answers: Object.fromEntries(answers), missingFieldIds };
}

/**
 * Template readers provide the normalized fields of a published revision. The
 * writer guards all expected fields atomically, including the record version.
 * Evidence references are verified by the system for the owner and saved draft.
 */
export function createSaveAssessmentDraft({ templates, drafts, evidence }) {
  /**
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-001
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-002
   * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-037
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-124
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-126
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-133
   */
  return async function saveAssessmentDraft(actor, command) {
    const ownerId = requireOwner(actor);
    if (!isRecord(command)) throw invalidInput('draft');
    const { draftId = null, templateKey: requestedTemplateKey, revision, answers = {} } = command;
    let current = null;
    if (draftId !== null) {
      if (!isId(draftId)) throw invalidInput('draftId');
      current = await drafts.findByOwner(draftId, ownerId);
      if (current?.id !== draftId || current.ownerId !== ownerId) {
        throw draftError('ASSESSMENT_DRAFT_NOT_FOUND', 404, 'Không tìm thấy bản nháp.');
      }
      if (current.status !== DRAFT) throw draftError('ASSESSMENT_DRAFT_LOCKED', 409, 'Bản nháp đã được nộp.');
      if (!isRevision(current.version)) throw revisionConflict();
    }

    const templateKey = requestedTemplateKey === undefined ? current?.templateKey : requestedTemplateKey;
    if (!isId(templateKey)) throw invalidInput('templateKey');
    if (!isRevision(revision)) throw invalidInput('revision');
    if (!isRecord(answers)) throw invalidInput('answers');
    if (current !== null && (current.templateKey !== templateKey || current.revision !== revision)) {
      throw revisionConflict();
    }

    const template = await (current === null
      ? templates.findCurrent(templateKey)
      : templates.findRevision(templateKey, revision));
    if (template == null || template.templateKey !== templateKey) throw templateUnavailable();
    if (template.revision !== revision) throw revisionConflict();

    const fields = getFields(template);
    const saved = withoutRetiredPhotos(current?.answers ?? {}, current?.evidence, template.fields);
    const merged = new Map(Object.entries(
      withoutOtherTypes(template.fields, Object.fromEntries(mergeAnswers(saved, answers, fields))),
    ));
    const prepared = await prepareAnswers(merged, fields, (evidenceId, fieldId) => (
      draftId !== null && evidence.belongsToDraft({ evidenceId, draftId, ownerId, fieldId })
    ));

    const written = current === null
      ? await drafts.create({ ownerId, status: DRAFT, templateKey, revision, answers: prepared.answers })
      : await drafts.updateIfCurrent({
        id: draftId, ownerId, status: DRAFT, templateKey, revision, version: current.version,
      }, { answers: prepared.answers });
    if (!written) throw draftError('ASSESSMENT_DRAFT_CONFLICT', 409, 'Hồ sơ đã thay đổi. Vui lòng tải lại.');
    return { id: written.id, status: DRAFT, templateKey, revision, ...prepared };
  };
}
