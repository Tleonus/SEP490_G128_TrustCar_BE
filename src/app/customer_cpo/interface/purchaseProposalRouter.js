import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { validate } from '../purchase.validator.js';
import { Permissions, ROLE_PERMISSIONS, StaffRoles } from '../../../constants/appConstants.js';
import { requirePermission, requireRole } from '../../../middlewares/roleMiddleware.js';
import { sendSuccess } from '../../../utils/apiResponse.js';

const permission = Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL;
function breakdown({ resalePriceVnd, outsideCostsVnd, riskReserveVnd, targetProfitVnd, customerDesiredPriceVnd }) {
  return { resalePriceVnd, outsideCostsVnd, riskReserveVnd, targetProfitVnd, customerDesiredPriceVnd };
}

const unavailableReasons = new Set([
  'PURCHASE_COSTS_UNAVAILABLE', 'PURCHASE_POLICY_UNAVAILABLE', 'PURCHASE_PROPOSAL_UNAVAILABLE',
  'VALUATION_POLICY_UNAVAILABLE', 'VALUATION_PRICING_UNAVAILABLE', 'INSUFFICIENT_PRICING_DATA',
  'VALUATION_INPUT_INVALID', 'VALUATION_CALCULATION_FAILED',
  'MISSING_INPUTS', 'INVALID_INPUTS', 'NON_POSITIVE_TARGET_PROFIT', 'NON_POSITIVE_CEILING',
]);

function toResponse(result) {
  if (result.status === 'UNAVAILABLE') {
    const reason = unavailableReasons.has(result.reason) ? result.reason : 'PURCHASE_PROPOSAL_UNAVAILABLE';
    return { status: 'UNAVAILABLE', reason, ...(result.breakdown ? { breakdown: breakdown(result.breakdown) } : {}) };
  }
  const { id, requestId, createdAt, resaleEstimate, purchasePolicy, proposal } = result;
  const { priceVnd, range, method, asOf, policyVersion, sources } = resaleEstimate;
  return {
    status: 'AVAILABLE', id, requestId, createdAt,
    purchasePolicy: {
      version: purchasePolicy.version, resalePriceStrategy: purchasePolicy.resalePriceStrategy,
    },
    resaleEstimate: {
      priceVnd, range: { minVnd: range.minVnd, maxVnd: range.maxVnd }, method, asOf, policyVersion,
      sources: sources.map(({ id, source, kind, priceVnd, observedAt }) => ({ id, source, kind, priceVnd, observedAt })),
    },
    outsideCosts: result.outsideCosts.map(({ code, amountVnd, evidenceRef }) => ({ code, amountVnd, evidenceRef })),
    proposal: {
      ceilingVnd: proposal.ceilingVnd,
      recommendedPurchaseVnd: proposal.recommendedPurchaseVnd,
      expectedProfitVnd: proposal.expectedProfitVnd,
      customerPriceStatus: proposal.customerPriceStatus,
      breakdown: breakdown(proposal.breakdown),
    },
  };
}

const errors = {
  UNAUTHENTICATED: [401, 'Vui lòng đăng nhập.'],
  FORBIDDEN: [403, 'Bạn không có quyền xem đề xuất thu mua.'],
  VALIDATION_ERROR: [422, 'Thông tin đề xuất thu mua không hợp lệ.'],
  PURCHASE_PROPOSAL_REFERENCE_CONFLICT: [409, 'Mã yêu cầu đã được dùng với dữ liệu khác.'],
  PURCHASE_PROPOSAL_UNAVAILABLE: [503, 'Chưa thể xử lý đề xuất thu mua. Vui lòng thử lại.'],
};

function respondError(error, _req, res, _next) {
  if (res.headersSent) return _next(error);
  let code = Object.hasOwn(errors, error?.code) ? error.code : 'PURCHASE_PROPOSAL_UNAVAILABLE';
  if (error?.statusCode === 401) code = 'UNAUTHENTICATED';
  if (error?.statusCode === 403) code = 'FORBIDDEN';
  const [status, message] = errors[code];
  return res.status(status).json({
    success: false, code, error_code: code, message,
    request_id: randomUUID(), timestamp: new Date().toISOString(),
  });
}

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017 */
export function createPurchaseProposalRouter({ auth, getApplication }) {
  const router = Router();
  router.post('/purchase-proposals', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }, auth, requireRole(...StaffRoles), requirePermission(permission), (req, res, next) => {
    return Promise.resolve().then(async () => {
      const command = validate(req.body);
      const application = getApplication();
      if (!application) throw new Error('Purchase proposal application unavailable.');
      const actor = {
        id: req.userId,
        permissions: Array.isArray(req.userPermissions)
          ? req.userPermissions : (ROLE_PERMISSIONS[req.user.roleName] ?? []),
      };
      return sendSuccess(res, 200, 'OK', toResponse(await application(actor, command)));
    }).catch(next);
  });
  router.use(respondError);
  return router;
}
