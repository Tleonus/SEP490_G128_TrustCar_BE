/**
 * @file staff_sell_requests/contractController.js
 * @description HTTP handlers of consignment contracts and their payment records. No business logic.
 */

import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { handle, idOf, send, sendImage } from '../customer_sell_requests/controller.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import {
  assigneeInput, closeInput, contractInput, evidenceId, paymentInput, signatureInput, validate, validateQuery, versionInput,
} from './validator.js';

/** @param {{ call: Function, change: Function }} helpers Those of the staff controller. */
export function createContractHandlers({ call, change }) {
  return {
    claimContract: change('claimContract', versionInput),
    reassignContract: change('reassignContract', assigneeInput),
    saveContract: change('saveContract', contractInput),
    submitContract: change('submitContract', contractInput),
    approveContract: change('approveContract', versionInput),
    rejectContract: change('rejectContract', closeInput),
    reopenContract: change('reopenContract', closeInput),
    stopContract: change('stopContract', closeInput),
    signContract: change('signContract', signatureInput),
    recordPayment: change('recordPayment', paymentInput),
    voidPayment: change('voidPayment', closeInput),
    printContract: handle(async (req, res) => send(res, await call(req, 'printContract', idOf(req)))),
    addContractPage: handle(async (req, res) => {
      const input = validateQuery(versionInput, { ...req.body });
      if (!req.file) throw sellRequestError('VALIDATION_ERROR');
      return send(res, await call(req, 'addContractPage', idOf(req), { ...input, bytes: req.file.buffer }), 201);
    }),
    removeContractPage: handle(async (req, res) => {
      const pageId = validate(evidenceId, req.params.pageId);
      return send(res, await call(req, 'removeContractPage', idOf(req), pageId, validateQuery(versionInput, req.query)));
    }),
    readContractPage: handle(async (req, res) => {
      sendImage(res, await call(req, 'readContractPage', idOf(req), validate(evidenceId, req.params.pageId), photoSizeOf(req.query)));
    }),
  };
}
