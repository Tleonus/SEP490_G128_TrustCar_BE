import { createGetInspectionReport } from './getInspectionReport.js';
import { createInspectionReportRepository } from '../../repositories/inspectionReportRepository.js';

export function wireInspectionReport() {
  return createGetInspectionReport({ reader: createInspectionReportRepository() });
}
