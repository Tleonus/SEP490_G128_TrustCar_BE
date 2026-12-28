/**
 * @file src/app/leads/public.router.js
 * @description Public lead intake (/api/v1/leads).
 *
 * Split from router.js on purpose: Express's app.use path matching means a
 * rate limiter mounted on `/api/v1/leads` would also throttle the staff
 * pipeline reads. Keeping the public POST in its own router lets the limiter
 * apply to exactly one endpoint.
 *
 * Ref: KAN-48
 */

import { submitEnquirySchema } from './public.validator.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as leadController from './controller.js';
import { optionalAuth } from '../../middlewares/authMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';

const router = Router();

/** Contact-form abuse guard: 5 enquiries per IP per 10 minutes. */
const enquiryLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max:      5,
  standardHeaders: true,
  legacyHeaders:   false,
  message: {
    success: false,
    message: 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau 10 phút hoặc gọi hotline.',
    code:    'ENQUIRY_RATE_LIMIT',
  },
});

/**
 * @route   POST /api/v1/leads
 * @access  Public
 * @desc    Accepts the public contact form and the car-detail consultation modal.
 *          Field names match the front-end payload exactly (snake_case).
 */
router.post(
  '/',
  enquiryLimiter,
  optionalAuth,
  validate(submitEnquirySchema),
  (req, res, next) => {
    // Normalize the two accepted spellings into the shape leadService expects,
    // without changing the service contract.
    req.body = {
      fullName:  req.body.full_name || req.body.fullName,
      phone:     req.body.phone_number,
      email:     req.body.email || null,
      message:   req.body.request_content || req.body.message || null,
      vehicleCode: req.body.vehicleCode || null,
      pagePath:  req.body.page_path || null,
    };
    next();
  },
  leadController.submitEnquiry
);

export default router;
