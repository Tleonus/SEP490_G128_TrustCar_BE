/**
 * @file staff_sell_requests/handoverController.js
 * @description HTTP handlers of the record signed when the showroom takes a car in. No business logic.
 */

import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { handle, idOf, send, sendImage } from '../customer_sell_requests/controller.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import { assigneeInput, closeInput, evidenceId, handoverInput, photoInput, validate, validateQuery, versionInput } from './validator.js';

/** @param {{ call: Function, change: Function }} helpers Those of the staff controller. */
export function createHandoverHandlers({ call, change }) {
  const add = (method, schema) => handle(async (req, res) => {
    const input = validateQuery(schema, { ...req.body });
    if (!req.file) throw sellRequestError('VALIDATION_ERROR');
    return send(res, await call(req, method, idOf(req), { ...input, bytes: req.file.buffer }), 201);
  });
  const read = (method, param) => handle(async (req, res) => {
    sendImage(res, await call(req, method, idOf(req), validate(evidenceId, req.params[param]), photoSizeOf(req.query)));
  });
  const remove = (method, param) => handle(async (req, res) => {
    const fileId = validate(evidenceId, req.params[param]);
    return send(res, await call(req, method, idOf(req), fileId, validateQuery(versionInput, req.query)));
  });

  return {
    claimHandover: change('claimHandover', versionInput),
    reassignHandover: change('reassignHandover', assigneeInput),
    saveHandover: change('saveHandover', handoverInput),
    submitHandover: change('submitHandover', versionInput),
    approveHandover: change('approveHandover', versionInput),
    rejectHandover: change('rejectHandover', closeInput),
    printHandover: handle(async (req, res) => send(res, await call(req, 'printHandover', idOf(req)))),
    addHandoverPhoto: add('addHandoverPhoto', photoInput),
    readHandoverPhoto: read('readHandoverPhoto', 'photoId'),
    removeHandoverPhoto: remove('removeHandoverPhoto', 'photoId'),
    addHandoverPage: add('addHandoverPage', versionInput),
    readHandoverPage: read('readHandoverPage', 'pageId'),
    removeHandoverPage: remove('removeHandoverPage', 'pageId'),
  };
}
