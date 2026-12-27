/**
 * @file inspections/router.js
 * @description CPO inspection routes (/api/v1/inspections).
 */

import { Router } from 'express';
import { Permissions, Roles, StaffRoles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { wireInspection } from '../../helpers/inspections/wireInspection.js';
import { requireAdmin, requirePermission, requireRole } from '../../middlewares/roleMiddleware.js';
import { objectIdParamSchema } from '../../middlewares/validateMiddleware.js';
import { quickInspectSchema, rejectInspectionSchema } from '../../helpers/inspections/quickInspectionValidator.js';
import {
  certificateListQuery, draftPatch, inspectionQueueQuery, proposalCreateBody, proposalDraftBody, proposalListQuery,
  proposalSubmitBody, submitBody, templateKeyParams,
} from './validator.js';
import { createInspectionController } from './controller.js';
import { sendInspectionError } from '../../helpers/inspections/inspectionResponses.js';

const inspector = requireRole(Roles.INSPECTOR_STAFF);
// All staff may read certificate-level information (a salesperson must know
// whether the car is CPO before selling it); only INSPECTOR_STAFF/MANAGER may open the
// raw record with the full checklist answers.
const read = [requireRole(...StaffRoles), requirePermission(Permissions.INSPECTION_READ)];
const readInspection = [requireRole(Roles.INSPECTOR_STAFF, Roles.MANAGER), requirePermission(Permissions.INSPECTION_READ)];
const write = [inspector, requirePermission(Permissions.INSPECTION_WRITE)];
const submit = [inspector, requirePermission(Permissions.INSPECTION_SUBMIT)];
const submitTemplate = [...write, requirePermission(Permissions.INSPECTION_SUBMIT)];
const admin = [requireAdmin, requirePermission(Permissions.INSPECTION_ADMIN)];
// Separation of duties: once a car is certified, putting it on the floor is a
// commercial decision owned by SALES_STAFF (or MANAGER) through car:status_change.
// The inspector's responsibility ends when the record is submitted.
const approveForSale = [
  requireRole(Roles.SALES_STAFF, Roles.MANAGER),
  requirePermission(Permissions.CAR_STATUS_CHANGE),
];

function validate(schema, property, options) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req[property], { abortEarly: false, ...options });
    if (error) {
      const errors = error.details.map(({ path, type }) => ({
        field: type === 'object.unknown' ? path.slice(0, -1).join('.') || property : path.join('.') || property,
        message: type === 'object.unknown' ? 'Unsupported field.' : 'Invalid or missing value.',
      }));
      return sendInspectionError(res, { code: 'VALIDATION_ERROR', errors });
    }
    req[property] = value;
    return next();
  };
}

const byId = validate(objectIdParamSchema, 'params');
const byTemplateKey = validate(templateKeyParams, 'params');
const strictBody = (schema) => validate(schema, 'body', { convert: false, stripUnknown: false });
const compatibleBody = (schema) => validate(schema, 'body', { stripUnknown: true });

/** Protected router. Mount once under /api/v1/inspections with the application's verifyToken. */
export function createInspectionRouter({ useCases, authenticate }) {
  const router = Router();
  const controller = createInspectionController(useCases);
  router.use(authenticate);

  router.get('/form-templates/:templateKey', readInspection, byTemplateKey, controller.getTemplate);
  const proposals = '/form-template-proposals';
  router.get(proposals, write, validate(proposalListQuery, 'query'), controller.listTemplateProposals);
  router.get(`${proposals}/:id`, write, byId, controller.getTemplateProposal);
  router.post(proposals, write, strictBody(proposalCreateBody), controller.createTemplateProposal);
  router.put(`${proposals}/:id`, write, byId, strictBody(proposalDraftBody), controller.updateTemplateProposal);
  router.post(`${proposals}/:id/submit`, submitTemplate, byId, strictBody(proposalSubmitBody), controller.submitTemplateProposal);

  router.get('/queue', inspector, read, validate(inspectionQueueQuery, 'query'),
    controller.listQueue);
  router.get('/certificates', read, validate(certificateListQuery, 'query'),
    controller.listCertificates);
  router.get('/certificates/:id', read, byId, controller.getCertificateDetail);
  router.get('/cars/:id/current-certificate', read, byId, controller.getCurrentCertificate);
  router.get('/cars/:id', inspector, read, byId, controller.getInspectionCar);
  router.post('/cars/:id/draft', write, byId, controller.createDraft);
  router.post('/cars/:id/inspect', write, byId, compatibleBody(quickInspectSchema), controller.inspectCar);
  router.post('/cars/:id/upload-signature', write, byId, controller.signQuickInspectionUpload);
  router.put('/cars/:id/approve-sale', approveForSale, byId, controller.approveSale);

  router.get('/:id', readInspection, byId, controller.getInspection);
  router.patch('/:id', write, byId, compatibleBody(draftPatch), controller.updateDraft);
  router.post('/:id/upload-signature', write, byId, controller.signInspectionUpload);
  router.post('/:id/submit', submit, byId, strictBody(submitBody), controller.submitInspection);
  router.put('/:id/reject', admin, byId, compatibleBody(rejectInspectionSchema), controller.rejectInspection);

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    return sendInspectionError(res, error);
  });
  return router;
}

export default createInspectionRouter({ useCases: wireInspection(), authenticate: verifyToken });
