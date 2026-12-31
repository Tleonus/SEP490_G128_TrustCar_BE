/**
 * @file staff_purchase_requests/controller.js
 * @description HTTP handlers of the staff purchase API. No business logic.
 */

import { Roles } from '../../constants/appConstants.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import { purchaseError } from '../../helpers/purchase_requests/domain/status.js';
import { guard, handle, idOf, send, sendCreated, sendPage } from '../customer_purchase_requests/controller.js';
import {
  assigneeInput, cancelInput, createInput, depositInput, slipId, slipInput, staffListQuery, validate, validateQuery, versionInput,
} from '../customer_purchase_requests/validator.js';

/** @param {{ getApplication: () => Promise<object> }} dependencies */
export function createStaffPurchaseController({ getApplication }) {
  const attachApplication = guard(async req => {
    const roles = req.userRoleNames?.length ? req.userRoleNames : [req.user.roleName];
    req.purchaseActor = {
      id: String(req.userId), name: req.user.fullName ?? null, roles, role: roles.includes(Roles.MANAGER) ? Roles.MANAGER : Roles.SALES_STAFF,
    };
    req.purchases = await getApplication();
  });
  const call = (req, method, ...args) => req.purchases[method](req.purchaseActor, ...args);
  const change = (method, schema) => handle(async (req, res) => send(res, await call(req, method, idOf(req), validate(schema, req.body))));

  return {
    attachApplication,
    create: handle(async (req, res) => sendCreated(res, await call(req, 'create', validate(createInput, req.body)))),
    list: handle(async (req, res) => {
      const query = validateQuery(staffListQuery, req.query);
      return sendPage(res, await call(req, 'list', query), query);
    }),
    get: handle(async (req, res) => send(res, await call(req, 'get', idOf(req)))),
    confirm: change('confirm', versionInput),
    cancel: change('cancel', cancelInput),
    reassign: change('reassign', assigneeInput),
    startDeposit: change('startDeposit', depositInput),
    addPolicySlip: handle(async (req, res) => {
      const input = validateQuery(slipInput, { ...req.body });
      if (!req.file) throw purchaseError('VALIDATION_ERROR', [{ field: 'file', message: 'Vui lòng chọn ảnh phiếu đã ký.' }]);
      return send(res, await call(req, 'addPolicySlip', idOf(req), { ...input, bytes: req.file.buffer }), 201);
    }),
    readPolicySlip: handle(async (req, res) => {
      const { bytes, contentType } = await call(req, 'readPolicySlip', idOf(req), validate(slipId, req.params.slipId), photoSizeOf(req.query));
      res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
    }),
  };
}
