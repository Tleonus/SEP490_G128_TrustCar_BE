import { wireInspection } from './infra/wireInspection.js';
import { createInspectionRouter } from './interface/inspectionRouter.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';

export default createInspectionRouter({ useCases: wireInspection(), authenticate: verifyToken });
