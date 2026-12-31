/**
 * @file helpers/sell_requests/usecases/revisionActions.js
 * @description Correcting a request nobody at the showroom has taken yet. The customer works on a
 * copy; the request changes only when the finished copy is sent, in one guarded write.
 */

import { contentOf, isId, readContent, sameContent } from '../../customer_cpo/usecases/sellRequestContent.js';
import { findReviewDueAt } from '../domain/reviewDeadline.js';
import { nextStatus, SellRequestAction, sellRequestError } from '../domain/status.js';
import { customerDetail } from '../views.js';

const { EDIT } = SellRequestAction;

/**
 * @param {{ drafts: object, valuations: object, templates: object, media?: { remove: Function }, businessHours: () => Promise<object>,
 *   now: () => number, readOwned: Function, requireCurrent: Function, apply: Function }} ports
 */
export function createRevisionActions({ drafts, valuations, templates, media, businessHours, now, readOwned, requireCurrent, apply }) {
  const discard = photo => media.remove(photo)
    .catch(() => console.error(`Customer photo ${photo.id} was not deleted from storage.`));

  return {
    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-164
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-167
     */
    async openRevision(actor, id, { version, restart }) {
      const record = await readOwned(actor, id);
      nextStatus(EDIT, record.status);
      requireCurrent(record, version);
      const { templateKey, revision, submission, evidence = [] } = record.assessmentSnapshot;
      const copy = await drafts.openRevision({
        ownerId: record.ownerId, requestId: record.id, sourceId: record.input.assessmentId, templateKey, revision,
        answers: submission.answers, evidence: evidence.map(photo => ({ ...photo, phase: 'assessment', shared: true })),
      }, { restart });
      await Promise.all(copy.replaced.filter(photo => !photo.shared).map(discard));
      return { assessmentId: copy.id };
    },

    /**
     * Taking the request and correcting it are both guarded by its version, so only one wins.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-165
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-166
     */
    async edit(actor, id, { version, ...command }) {
      const input = readContent(command);
      const record = await readOwned(actor, id);
      // The answer to an earlier try may have been lost on the way.
      if (sameContent(record.input, input)) return customerDetail(record, now());
      nextStatus(EDIT, record.status);
      requireCurrent(record, version);
      const draft = isId(input.assessmentId) ? await drafts.findByOwner(input.assessmentId, record.ownerId) : null;
      if (draft?.revisionOf !== record.id || draft.ownerId !== record.ownerId) throw sellRequestError('ASSESSMENT_NOT_FOUND');
      const asOf = now();
      const content = await contentOf(draft, { templates, valuations, asOf });
      const updated = await apply(actor, record, EDIT, {
        set: {
          input, ...content, firstInput: record.firstInput ?? record.input, reviewDueAt: await findReviewDueAt(asOf, businessHours),
        },
        asOf,
      });
      if (!updated) {
        nextStatus(EDIT, (await readOwned(actor, id)).status);
        throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
      }
      return customerDetail(updated, now());
    },
  };
}
