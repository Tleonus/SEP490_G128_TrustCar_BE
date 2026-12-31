/**
 * @file customer_valuations/controller.js
 * @description HTTP handlers of customer vehicle assessments and valuations: read the
 * request, call the application, shape the response. No business logic.
 */

import { sendError, sendSuccess } from '../../utils/apiResponse.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import {
  createInput, editInput, estimateInput, historyQuery, key, requestError, submitInput, templateKey, validate,
} from './validator.js';

const knownErrors = new Map([
  ['FEATURE_UNAVAILABLE', [503, 'Tính giá tham khảo chưa được bật. Bạn vẫn có thể liên hệ showroom.']],
  ['VALIDATION_ERROR', [422, 'Dữ liệu không hợp lệ. Vui lòng kiểm tra lại.']],
  ['UNAUTHENTICATED', [401, 'Vui lòng đăng nhập.']],
  ['FORBIDDEN', [403, 'Bạn không có quyền thực hiện thao tác này.']],
  ['ASSESSMENT_NOT_FOUND', [404, 'Không tìm thấy hồ sơ.']],
  ['ASSESSMENT_DRAFT_NOT_FOUND', [404, 'Không tìm thấy hồ sơ.']],
  ['ASSESSMENT_EVIDENCE_NOT_FOUND', [404, 'Không tìm thấy ảnh phù hợp với hồ sơ.']],
  ['ASSESSMENT_DRAFT_LOCKED', [409, 'Phiếu đã nộp.']],
  ['ASSESSMENT_REVISION_CONFLICT', [409, 'Phiên bản hồ sơ đã thay đổi. Vui lòng tải lại.']],
  ['ASSESSMENT_DRAFT_CONFLICT', [409, 'Hồ sơ đã thay đổi. Vui lòng tải lại.']],
  ['ASSESSMENT_TEMPLATE_NOT_AVAILABLE', [409, 'Chưa có mẫu tự đánh giá phù hợp.']],
  ['ASSESSMENT_EVIDENCE_LIMIT', [409, 'Mục này đã đủ số ảnh cho phép.']],
  ['ASSESSMENT_PHOTOS_REQUIRED', [422, 'Còn thiếu ảnh bắt buộc.']],
  ['ASSESSMENT_MEDIA_UNAVAILABLE', [503, 'Hiện chưa thể lưu hoặc đọc ảnh. Vui lòng thử lại.']],
]);

/** These errors name the questions to fix; the names come from the published form, not from the customer. */
const codesWithFields = new Set(['ASSESSMENT_PHOTOS_REQUIRED', 'VALIDATION_ERROR']);

const handle = action => (req, res, next) => Promise.resolve().then(() => action(req, res)).catch(next);

export function respondError(error, _req, res, _next) {
  const known = knownErrors.get(error?.code);
  const isAuthError = error?.statusCode === 401 || error?.statusCode === 403;
  const status = known?.[0] ?? (isAuthError ? error.statusCode : 503);
  const code = known ? error.code : isAuthError ? (status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN') : 'VALUATION_UNAVAILABLE';
  const message = known?.[1] ?? (isAuthError
    ? (status === 401 ? 'Vui lòng đăng nhập.' : 'Bạn không có quyền thực hiện thao tác này.')
    : 'Tạm thời chưa thể xử lý định giá. Vui lòng thử lại.');
  return sendError(res, status, message, code, codesWithFields.has(code) ? error.errors ?? null : null);
}

const ownedId = req => validate(key, req.params.id);
const send = (res, data, status = 200) => sendSuccess(res, status, 'OK', data);
const invoke = (req, method, ...args) => req.customerValuation[method](req.valuationActor, ...args);

/** @param {{ getApplication: () => object|null }} dependencies */
export function createCustomerValuationController({ getApplication }) {
  /** The owner is derived only from the verified request context, never from the body. */
  const attachApplication = (req, _res, next) => {
    try {
      const application = getApplication();
      if (!application) throw requestError('FEATURE_UNAVAILABLE', 503);
      const userId = req.userId ?? req.user?._id?.toString?.();
      const customerId = req.user?.customer;
      if (typeof userId !== 'string' || !userId || !customerId) throw requestError('FORBIDDEN', 403);
      req.customerValuation = application;
      req.valuationActor = { id: userId, customerId: String(customerId._id ?? customerId) };
      return next();
    } catch (error) {
      return next(error);
    }
  };

  /** Checks ownership before the upload middleware reads any bytes. */
  const requireOwner = (req, _res, next) => {
    try {
      req.valuationAssessmentId = ownedId(req);
      return Promise.resolve(invoke(req, 'requireOwner', req.valuationAssessmentId)).then(() => next(), next);
    } catch (error) {
      return next(error);
    }
  };

  return {
    attachApplication,
    requireOwner,
    getTemplate: handle(async (req, res) => (
      send(res, await invoke(req, 'getTemplate', validate(templateKey, req.params.templateKey)))
    )),
    listVehicleOptions: handle(async (req, res) => send(res, { items: await invoke(req, 'listVehicleOptions') })),
    createAssessment: handle(async (req, res) => (
      send(res, await invoke(req, 'save', validate(createInput, req.body)), 201)
    )),
    listAssessments: handle(async (req, res) => {
      const { limit, cursor } = validate(historyQuery, req.query);
      return send(res, await invoke(req, 'listAssessments', { limit: Number(limit), cursor }));
    }),
    getAssessment: handle(async (req, res) => send(res, await invoke(req, 'getAssessment', ownedId(req)))),
    updateAssessment: handle(async (req, res) => (
      send(res, await invoke(req, 'save', { ...validate(editInput, req.body), draftId: ownedId(req) }))
    )),
    uploadEvidence: handle(async (req, res) => (
      send(res, await invoke(req, 'uploadEvidence', req.valuationAssessmentId,
        validate(key, req.body?.fieldId), req.file), 201)
    )),
    readEvidence: handle(async (req, res) => {
      const { bytes, contentType } = await invoke(req, 'readEvidence', ownedId(req),
        validate(key, req.params.evidenceId), photoSizeOf(req.query));
      res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
    }),
    removeEvidence: handle(async (req, res) => (
      send(res, await invoke(req, 'removeEvidence', ownedId(req), validate(key, req.params.evidenceId)))
    )),
    submitAssessment: handle(async (req, res) => (
      send(res, await invoke(req, 'submit', { ...validate(submitInput, req.body), draftId: ownedId(req) }))
    )),
    getValuationForm: handle(async (req, res) => (
      send(res, await invoke(req, 'getValuationForm', ownedId(req)))
    )),
    getLatestValuation: handle(async (req, res) => (
      send(res, await invoke(req, 'getLatestValuation', ownedId(req)))
    )),
    estimateValuation: handle(async (req, res) => (
      send(res, await invoke(req, 'estimate', { ...validate(estimateInput, req.body), assessmentId: ownedId(req) }))
    )),
  };
}
