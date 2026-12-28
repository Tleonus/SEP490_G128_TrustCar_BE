import { Router } from 'express';
import healthController from './controller.js';

const router = Router();

router.get('/', healthController.liveness);
router.get('/ready', healthController.readiness);

export default router;
