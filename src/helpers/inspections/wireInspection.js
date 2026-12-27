import { generateCpoCertificate } from './inspectionVerdict.js';
import { listRecordImages } from './inspectionSubmitRules.js';
import { isDuplicateKey } from './inspectionShared.js';
import { approveSale } from '../../app/inspections/service.js';
import { buildHistoryVerifyHash } from '../../app/vehicle_history/service.js';
import { createApproveInspection } from './usecases/approveInspection.js';
import { createInspectionDraftUseCases } from './usecases/manageDrafts.js';
import { createFormTemplateUseCases } from './usecases/manageTemplates.js';
import { createTemplateProposalUseCases } from './usecases/manageTemplateProposals.js';
import { createQuickInspection } from './usecases/quickInspection.js';
import { createRejectInspection } from './usecases/rejectInspection.js';
import { createInspectionUploadSigning } from './usecases/signInspectionUpload.js';
import { createSubmitInspection } from './usecases/submitInspection.js';
import { createFormTemplateRepository } from '../../repositories/inspections/formTemplateRepository.js';
import { createInspectionCarRepository } from '../../repositories/inspections/inspectionCarRepository.js';
import { createInspectionMediaAdapter } from './inspectionMediaAdapter.js';
import { createInspectionRecordRepository } from '../../repositories/inspections/inspectionRecordRepository.js';
import { createInspectionResultRepository } from '../../repositories/inspections/inspectionResultRepository.js';
import { createInspectionUnitOfWork } from './inspectionUnitOfWork.js';
import { createInspectionListingRepository } from '../../repositories/inspections/inspectionListingRepository.js';

/** Compose the ports for the inspection module. The application's router owns mounting. */
export function wireInspection({
  makeTemplates = createFormTemplateRepository,
  makeRecords = createInspectionRecordRepository,
  makeCars = createInspectionCarRepository,
  listings = createInspectionListingRepository(),
  bindAudit,
  runTransaction,
  media = createInspectionMediaAdapter(),
} = {}) {
  const templates = makeTemplates();
  const records = makeRecords();
  const results = createInspectionResultRepository();
  const cars = makeCars();
  const unitOfWork = createInspectionUnitOfWork({
    bindTemplates: (session) => makeTemplates({ session }),
    bindRecords: (session) => makeRecords({ session }),
    bindCars: (session) => makeCars({ session }),
    bindAudit,
    runTransaction,
  });
  const isInspectionImageUrl = media.isInspectionImageUrl;
  const verdictDependencies = {
    unitOfWork, generateCpoCertificate, buildHistoryVerifyHash,
    isCertificateCollision: (error) => isDuplicateKey(error, 'cpoCertificateId'),
  };

  return {
    ...createFormTemplateUseCases({ templates, unitOfWork }),
    ...createTemplateProposalUseCases({ templates, unitOfWork }),
    ...createInspectionDraftUseCases({ templates, records, results, cars, listings, unitOfWork, isInspectionImageUrl }),
    ...createInspectionUploadSigning({ records, cars, media }),
    submitInspection: createSubmitInspection({ ...verdictDependencies, isInspectionImageUrl, listRecordImages }),
    rejectInspection: createRejectInspection({ unitOfWork }),
    approveInspection: createApproveInspection({ ...verdictDependencies, listRecordImages }),
    inspectCar: createQuickInspection({
      ...verdictDependencies, isQuickInspectionImageUrl: media.isQuickInspectionImageUrl,
    }),
    approveSale,
  };
}
