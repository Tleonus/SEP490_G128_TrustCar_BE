/**
 * @file inspections/controller.js
 * @description HTTP handlers of the CPO inspection workflow: read the request, call the
 * use case, shape the response. No business logic.
 */

import { sendPaginated } from '../../utils/apiResponse.js';
import { carResponse, inspectionResponse, result, sendInspectionError, verdictResponse } from '../../helpers/inspections/inspectionResponses.js';

function actor(req) {
  return { id: req.userId, roleNames: req.userRoleNames, permissions: req.userPermissions };
}

function handle(run, { status = 200, message, project, conflictingCarStatus = false }) {
  const send = result(status, message, project);
  return async (req, res) => {
    try {
      return send(res, await run(req));
    } catch (error) {
      return sendInspectionError(res, error, { conflictingCarStatus });
    }
  };
}

function list(run, message) {
  return async (req, res) => {
    try {
      const { items, ...pagination } = await run(req.query);
      return sendPaginated(res, message, items, pagination);
    } catch (error) {
      return sendInspectionError(res, error);
    }
  };
}

/** @param {object} useCases the wired inspection use cases (see wireInspection.js) */
export function createInspectionController(useCases) {
  return {
    getTemplate: handle(
      (req) => useCases.getTemplate(req.params.templateKey),
      { message: 'Inspection form template retrieved.' },
    ),
    listTemplateProposals: handle(
      (req) => useCases.listTemplateProposals(req.userId, req.query), { message: 'Template proposals retrieved.' },
    ),
    getTemplateProposal: handle(
      (req) => useCases.getTemplateProposal(req.params.id, req.userId), { message: 'Template proposal retrieved.' },
    ),
    createTemplateProposal: handle(
      (req) => useCases.createTemplateProposal(req.userId, req.body), { status: 201, message: 'Template proposal created.' },
    ),
    updateTemplateProposal: handle(
      (req) => useCases.updateTemplateProposal(req.params.id, req.userId, req.body), { message: 'Template proposal saved.' },
    ),
    submitTemplateProposal: handle(
      (req) => useCases.submitTemplateProposal(req.params.id, req.userId), { message: 'Template revision published.' },
    ),
    listQueue: list(useCases.listQueue, 'Vehicles for inspection retrieved.'),
    listCertificates: list(useCases.listCertificates, 'CPO certificates retrieved.'),
    getCertificateDetail: handle(
      (req) => useCases.getCertificateDetail(req.params.id),
      { message: 'CPO certificate retrieved.', project: ({ car, ...certificate }) => ({
        ...certificate, car: carResponse(car),
      }) },
    ),
    getCurrentCertificate: handle(
      (req) => useCases.getCurrentCertificate(req.params.id), { message: 'Current CPO certificate retrieved.' },
    ),
    getInspectionCar: handle(
      (req) => useCases.getInspectionCar(req.params.id),
      { message: 'Vehicle for inspection retrieved.', project: ({ car, openInspection }) => ({
        car: carResponse(car), openInspection,
      }) },
    ),
    createDraft: handle(
      (req) => useCases.createDraft(req.params.id, req.userId),
      { status: 201, message: 'Inspection draft created.', project: inspectionResponse },
    ),
    inspectCar: handle(
      (req) => useCases.inspectCar(req.params.id, actor(req), req.body),
      { message: 'Inspection evaluated and recorded successfully.', project: verdictResponse },
    ),
    signQuickInspectionUpload: handle(
      (req) => useCases.signQuickInspectionUpload(req.params.id, actor(req)),
      { message: 'Upload signature issued.' },
    ),
    approveSale: handle(
      (req) => useCases.approveSale(req.params.id),
      { message: 'Car approved for sale successfully.' },
    ),
    getInspection: handle(
      (req) => useCases.getInspection(req.params.id),
      { message: 'Inspection retrieved.', project: inspectionResponse },
    ),
    updateDraft: handle(
      (req) => useCases.updateDraft(req.params.id, req.userId, req.body),
      { message: 'Inspection draft saved.', project: inspectionResponse },
    ),
    signInspectionUpload: handle(
      (req) => useCases.signInspectionUpload(req.params.id, actor(req)),
      { message: 'Upload signature issued.' },
    ),
    submitInspection: handle(
      (req) => useCases.submitInspection(req.params.id, req.userId, req.body.baseRevision),
      { message: 'Inspection finalized.', project: verdictResponse, conflictingCarStatus: true },
    ),
    rejectInspection: handle(
      (req) => useCases.rejectInspection(req.params.id, req.userId, req.body.reason),
      { message: 'Inspection rejected and returned to draft.', project: inspectionResponse },
    ),
  };
}
