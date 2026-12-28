import { generateCpoCertificate } from '../inspectionVerdict.js';
import { listRecordImages } from '../inspectionSubmitRules.js';
import { isDuplicateKey } from '../inspectionShared.js';
import { approveSale } from '../service.js';
import { buildHistoryVerifyHash } from '../../vehicle_history/service.js';
import { createApproveInspection } from '../usecase/approveInspection.js';
import { createInspectionDraftUseCases } from '../usecase/manageDrafts.js';
import { createFormTemplateUseCases } from '../usecase/manageTemplates.js';
import { createTemplateProposalUseCases } from '../usecase/manageTemplateProposals.js';
import { createQuickInspection } from '../usecase/quickInspection.js';
import { createRejectInspection } from '../usecase/rejectInspection.js';
import { createInspectionUploadSigning } from '../usecase/signInspectionUpload.js';
import { createSubmitInspection } from '../usecase/submitInspection.js';
import { createFormTemplateRepository } from './formTemplateRepository.js';
import { createInspectionCarRepository } from './inspectionCarRepository.js';
import { createInspectionMediaAdapter } from './inspectionMediaAdapter.js';
import { createInspectionRecordRepository } from './inspectionRecordRepository.js';
import { createInspectionResultRepository } from './inspectionResultRepository.js';
import { createInspectionUnitOfWork } from './inspectionUnitOfWork.js';
import { createInspectionListingRepository } from './inspectionListingRepository.js';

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
