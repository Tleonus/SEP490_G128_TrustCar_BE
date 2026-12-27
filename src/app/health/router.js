/**
 * @file health/router.js
 * @description Liveness and readiness probes (/api/v1/health).
 */

import { Router } from 'express';
import healthController from './controller.js';

const router = Router();

router.get('/health',       healthController.liveness);
router.get('/health/ready', healthController.readiness);

export default router;
