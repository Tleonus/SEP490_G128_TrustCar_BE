/**
 * @file customer_valuations/router.js
 * @description Customer vehicle self-assessment and valuation routes
 * (/api/v1/customer/vehicle-assessments, CUSTOMER only).
 */

import { Router } from 'express';
import multer from 'multer';
import { Roles, UPLOAD } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createCustomerValuationController, respondError } from './controller.js';
import { getRuntimeApplication } from './service.js';
import { requestError } from './validator.js';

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
  const controller = createCustomerValuationController({ getApplication });
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.use(...auth);
  router.use(controller.attachApplication);

  router.get('/vehicle-options', controller.listVehicleOptions);
  router.get('/templates/:templateKey', controller.getTemplate);
  router.post('/', controller.createAssessment);
  router.get('/', controller.listAssessments);
  router.get('/:id', controller.getAssessment);
  router.patch('/:id', controller.updateAssessment);
  router.post('/:id/evidence', controller.requireOwner, upload, controller.uploadEvidence);
  router.get('/:id/evidence/:evidenceId', controller.readEvidence);
  router.delete('/:id/evidence/:evidenceId', controller.removeEvidence);
  router.post('/:id/submit', controller.submitAssessment);
  router.get('/:id/valuation-form', controller.getValuationForm);
  router.get('/:id/valuations/latest', controller.getLatestValuation);
  router.post('/:id/valuations', controller.estimateValuation);
  router.use(respondError);
  return router;
}

export default createCustomerValuationRouter({
  auth: [verifyToken, requireRole(Roles.CUSTOMER)],
  getApplication: getRuntimeApplication,
  upload: createValuationUploadMiddleware(),
});
