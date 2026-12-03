import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import Joi from 'joi';
import multer from 'multer';
import { CustomerPriceType } from '../../domain/customer-cpo/purchaseQuote.js';
import { sendError, sendSuccess } from '../../utils/apiResponse.js';
import { UPLOAD } from '../../constants/appConstants.js';

const key = Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/).required();
const templateKey = Joi.string().valid('GASOLINE', 'ELECTRIC').required();
const revision = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required();
const answer = Joi.alternatives().try(
  Joi.string().max(1000), Joi.number(), Joi.array().items(key).max(20),
).allow(null);
const answers = Joi.object().pattern(Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/), answer)
  .max(50).default({});
const createInput = Joi.object({ templateKey, revision, answers }).required();
const editInput = Joi.object({ revision, answers }).required();
const submitInput = Joi.object({ revision }).required();
const estimateInput = Joi.object({
  attemptId: key,
  answers,
  priceType: Joi.string().valid(...Object.values(CustomerPriceType)),
}).required();
const historyQuery = Joi.object({
  limit: Joi.string().pattern(/^(?:[1-9]|[12]\d|30)$/).default('12'),
  cursor: Joi.string().pattern(/^[A-Za-z0-9_-]{1,240}$/),
});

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
  ['ASSESSMENT_MEDIA_UNAVAILABLE', [503, 'Hiện chưa thể lưu hoặc đọc ảnh. Vui lòng thử lại.']],
]);

const requestError = (code, statusCode = 422) => Object.assign(new Error(code), { code, statusCode });

function validate(schema, value) {
  const result = schema.validate(value, { convert: false, abortEarly: false });
  if (result.error) throw requestError('VALIDATION_ERROR');
  return result.value;
}

const handle = action => (req, res, next) => Promise.resolve().then(() => action(req, res)).catch(next);

function respondError(error, _req, res, _next) {
  const known = knownErrors.get(error?.code);
  const isAuthError = error?.statusCode === 401 || error?.statusCode === 403;
  const status = known?.[0] ?? (isAuthError ? error.statusCode : 503);
  const code = known ? error.code : isAuthError ? (status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN') : 'VALUATION_UNAVAILABLE';
  const message = known?.[1] ?? (isAuthError
    ? (status === 401 ? 'Vui lòng đăng nhập.' : 'Bạn không có quyền thực hiện thao tác này.')
    : 'Tạm thời chưa thể xử lý định giá. Vui lòng thử lại.');
  return sendError(res, status, message, code);
}

export function createValuationUploadMiddleware({ maxBytes = UPLOAD.MAX_FILE_SIZE_BYTES } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError('Invalid upload limit.');
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1 },
    fileFilter: (_req, file, done) => {
      if (!UPLOAD.ALLOWED_MIME_TYPES.includes(file.mimetype)) return done(requestError('VALIDATION_ERROR'));
      return done(null, true);
    },
  }).single('file');

  return (req, res, next) => parse(req, res, error => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE' || error.code === 'LIMIT_UNEXPECTED_FILE' || error.name === 'MulterError') {
      return next(requestError('VALIDATION_ERROR'));
    }
    return next(error);
  });
}

/**
 * Mount behind the existing customer authentication and role middleware.
 * The owner is derived only from the verified request context; request bodies
 * never supply an owner ID.
 */
export function createCustomerValuationRouter({ auth, getApplication, upload }) {
  if (!Array.isArray(auth) || typeof getApplication !== 'function' || typeof upload !== 'function') {
    throw new TypeError('Customer valuation router requires auth, application, and upload middleware.');
  }
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.use(...auth);
  router.use((req, _res, next) => {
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
  });
  const ownedId = req => validate(key, req.params.id);
  const send = (res, data, status = 200) => sendSuccess(res, status, 'OK', data);
  const invoke = (req, method, ...args) => req.customerValuation[method](req.valuationActor, ...args);

  router.get('/templates/:templateKey', handle(async (req, res) => (
    send(res, await invoke(req, 'getTemplate', validate(templateKey, req.params.templateKey)))
  )));
  router.post('/', handle(async (req, res) => send(res, await invoke(req, 'save', validate(createInput, req.body)), 201)));
  router.get('/', handle(async (req, res) => {
    const { limit, cursor } = validate(historyQuery, req.query);
    return send(res, await invoke(req, 'listAssessments', { limit: Number(limit), cursor }));
  }));
  router.get('/:id', handle(async (req, res) => send(res, await invoke(req, 'getAssessment', ownedId(req)))));
  router.patch('/:id', handle(async (req, res) => (
    send(res, await invoke(req, 'save', { ...validate(editInput, req.body), draftId: ownedId(req) }))
  )));
  router.post('/:id/evidence', (req, _res, next) => {
    try {
      req.valuationAssessmentId = ownedId(req);
      return Promise.resolve(invoke(req, 'requireOwner', req.valuationAssessmentId)).then(() => next(), next);
    } catch (error) {
      return next(error);
    }
  }, upload, handle(async (req, res) => (
    send(res, await invoke(req, 'uploadEvidence', req.valuationAssessmentId,
      validate(key, req.body?.fieldId), req.file), 201)
  )));
  router.get('/:id/evidence/:evidenceId', handle(async (req, res) => {
    const { bytes, contentType } = await invoke(req, 'readEvidence', ownedId(req), validate(key, req.params.evidenceId));
    res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
  }));
  router.post('/:id/submit', handle(async (req, res) => (
    send(res, await invoke(req, 'submit', { ...validate(submitInput, req.body), draftId: ownedId(req) }))
  )));
  router.get('/:id/valuation-form', handle(async (req, res) => (
    send(res, await invoke(req, 'getValuationForm', ownedId(req)))
  )));
  router.get('/:id/valuations/latest', handle(async (req, res) => (
    send(res, await invoke(req, 'getLatestValuation', ownedId(req)))
  )));
  router.post('/:id/valuations', handle(async (req, res) => (
    send(res, await invoke(req, 'estimate', { ...validate(estimateInput, req.body), assessmentId: ownedId(req) }))
  )));
  router.use(respondError);
  return router;
}
