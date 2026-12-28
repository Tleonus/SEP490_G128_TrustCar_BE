/**
 * @file src/app/public_cars/router.js
 * @description Public vehicle catalog routes (/api/v1/public/cars).
 * No authentication required. GBR-11: Only AVAILABLE vehicles exposed.
 *
 * Ref: FE-01 (browse), FE-02 (filter), FE-03 (detail)
 */

import { Router } from 'express';
import * as publicCarController from './controller.js';
import * as carCompareController from '../car_compare/controller.js';
import { wireInspectionReport } from '../inspection_report/infra/wireInspectionReport.js';
import { createInspectionReportHandler } from '../inspection_report/interface/inspectionReportHandler.js';
import { validate, validateQuery } from '../../middlewares/validateMiddleware.js';
import { compareQuerySchema, compareAiInsightBodySchema } from '../car_compare/validator.js';

const router = Router();

// ── Routes ────────────────────────────────────────────────────────────────

/**
 * @route   GET /api/v1/public/cars/filters
 * @access  Public
 * @desc    Returns available filter options for the public catalog UI.
 *          Must be registered BEFORE /:id to avoid "filters" being treated as an ID.
 *          Ref: FE-02
 */
router.get('/filters', publicCarController.getFilterOptions);

/**
 * @route   GET /api/v1/public/cars/featured?limit=8
 * @access  Public
 * @desc    Returns the newest AVAILABLE/CPO-approved cars for the homepage.
 *          Must be before /:id so Express doesn't capture "featured" as an ID.
 *          Ref: FE-01 (homepage featured section)
 */
router.get('/featured', publicCarController.getFeaturedCars);

/**
 * @route   GET /api/v1/public/cars/compare?ids=a,b,c
 * @access  Public (guests, customers, staff and admins alike; no token needed)
 * @desc    Side-by-side comparison of 2–3 AVAILABLE vehicles (allow-listed fields only,
 *          the same public attributes the catalog already shows).
 *          Must be before /:id so Express doesn't capture "compare" as an ID.
 *          Ref: .sdd/features/vehicle-comparison/SPEC.md (REQ-005, 007, 008, 009)
 */
router.get('/compare', validateQuery(compareQuerySchema), carCompareController.compareCars);

/**
 * @route   POST /api/v1/public/cars/compare/ai-insight
 * @access  Public
 * @desc    On-demand AI quick analysis and situational recommendation for 2–3 compared vehicles.
 */
router.post('/compare/ai-insight', validate(compareAiInsightBodySchema), carCompareController.getCompareAiInsight);

/**
 * @route   GET /api/v1/public/cars
 * @access  Public
 * @desc    Paginated list of available vehicles with optional filters.
 *          Ref: FE-01, FE-02
 */
router.get('/', publicCarController.listAvailableCars);

/**
 * @route   GET /api/v1/public/cars/:id
 * @access  Public
 * @param   id - MongoDB ObjectId OR vehicleCode (TC-YYYY-NNNN)
 * @desc    Returns full detail for a single available vehicle.
 *          Ref: FE-03
 */
router.get('/:id', publicCarController.getCarDetail);

/**
 * @route   GET /api/v1/public/cars/:id/inspection-report
 * @access  Public
 * @param   id - MongoDB ObjectId OR vehicleCode (TC-YYYY-NNNN)
 * @desc    Public CPO inspection report (APPROVED_CPO or AVAILABLE cars with a certificate).
 *          Any other case → 404 INSPECTION_REPORT_NOT_FOUND.
 */
router.get('/:id/inspection-report', createInspectionReportHandler({ getInspectionReport: wireInspectionReport() }));

/**
 * @route   GET /api/v1/public/cars/:id/cpo-certificate.pdf
 * @access  Public
 * @param   id - MongoDB ObjectId OR vehicleCode (TC-YYYY-NNNN)
 * @desc    CPO certificate as a downloadable PDF with a QR code pointing at the
 *          public car page. Registered before /:id so the ".pdf" suffix is not
 *          swallowed by the detail route.
 */
router.get('/:id/cpo-certificate.pdf', publicCarController.getCpoCertificatePdf);

export default router;
