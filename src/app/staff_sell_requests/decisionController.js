/**
 * @file staff_sell_requests/decisionController.js
 * @description HTTP handlers for the answer a customer signs at the showroom. No business logic.
 */

import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { handle, idOf, send, sendImage } from '../customer_sell_requests/controller.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import { closeInput, decisionInput, evidenceId, validate, validateQuery, versionInput } from './validator.js';

export function createDecisionHandlers({ call, change }) {
  const slipOf = req => validate(evidenceId, req.params.photoId);
  return {
    addDecisionSlip: handle(async (req, res) => {
      const { version } = validateQuery(versionInput, { ...req.body });
      if (!req.file) throw sellRequestError('VALIDATION_ERROR');
      return send(res, await call(req, 'addDecisionSlip', idOf(req), { version, bytes: req.file.buffer }), 201);
    }),
    removeDecisionSlip: handle(async (req, res) => (
      send(res, await call(req, 'removeDecisionSlip', idOf(req), slipOf(req), validate(versionInput, req.body)))
    )),
    readDecisionSlip: handle(async (req, res) => {
      sendImage(res, await call(req, 'readDecisionSlip', idOf(req), slipOf(req), photoSizeOf(req.query)));
    }),
    recordDecision: change('recordDecision', decisionInput),
    cancelDecision: change('cancelDecision', closeInput),
  };
}
