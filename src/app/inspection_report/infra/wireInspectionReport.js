import { createGetInspectionReport } from '../usecase/getInspectionReport.js';
import { createInspectionReportRepository } from './inspectionReportRepository.js';

export function wireInspectionReport() {
  return createGetInspectionReport({ reader: createInspectionReportRepository() });
}
