/**
 * @file share_cars/router.js
 * @description Public HTML share routes, mounted at the application root
 * rather than under /api/v1 because crawlers must receive text/html.
 */

import { Router } from 'express';
import { renderSharePage } from './controller.js';

const router = Router();

router.get('/share/car/:code', renderSharePage);

export default router;
