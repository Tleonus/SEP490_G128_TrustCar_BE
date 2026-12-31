/**
 * @file helpers/sell_requests/usecases/inspectionActions.js
 * @description From the booked visit to the purchase offer: the car arrives or not, staff check
 * it at the showroom, then either offer one price or give the car back.
 */

import { randomUUID } from 'node:crypto';
import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { buildInspectionItems, normalizeInspection, requirePhotoRoom } from '../domain/inspection.js';
import { buildOffer, requireRefusedPurchase } from '../domain/offer.js';
import { normalizeNote } from '../domain/quote.js';
import { requireVisitDay, requireVisitPassed } from '../domain/visitTime.js';
import { VEHICLE_TYPE_FIELD, VehicleType } from '../../customer_cpo/domain/vehicleCatalog.js';
import { person } from './staffShared.js';

const { ARRIVE, MISS_VISIT, SAVE_INSPECTION, CHANGE_PHOTOS, OFFER, RETURN_CAR } = SellRequestAction;

/**
 * @param {{ tools: object, media: { put: Function, read: Function, remove: Function },
 *   templates: { findCurrent: Function }, notify: Function, now: () => number, makeId?: () => string }} ports
 */
export function createInspectionActions({ tools, media, templates, notify, now, makeId = randomUUID }) {
  const { read, present, open, write, apply, timestamp } = tools;

  const published = async key => {
    const template = await templates.findCurrent(key).catch(() => null);
    return template?.groups?.length ? template : null;
  };

  /**
   * Without the form nothing can be checked, so the request stays as it was booked. Customers
   * fill in one form for every type, so an electric car first looks for its own inspection form.
   * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-134
   */
  async function currentTemplate({ assessmentSnapshot: { templateKey, submission } }) {
    const isElectric = submission?.answers?.[VEHICLE_TYPE_FIELD] === VehicleType.ELECTRIC;
    const template = (isElectric && await published(VehicleType.ELECTRIC)) || await published(templateKey);
    if (!template) {
      console.error(`Second appraisal needs a published inspection form for ${templateKey}.`);
      throw sellRequestError('SELL_REQUEST_UNAVAILABLE');
    }
    return template;
  }

  const discard = photo => media.remove(photo)
    .catch(() => console.error(`Inspection photo ${photo.id} was not deleted from storage.`));

  return {
    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-046
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-050
     */
    async arrive(actor, id, { version }) {
      const { record, status } = await open(actor, id, ARRIVE, version);
      requireVisitDay(record.visit, now());
      const template = await currentTemplate(record);
      const at = timestamp();
      const items = buildInspectionItems(template, record);
      const inspection = {
        templateRevision: template.revision ?? null, arrivedAt: at, items, photos: [], draft: normalizeInspection(items, { items: [] }),
      };
      return present(await apply(actor, record, ARRIVE, { set: { status, inspection }, at }));
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-047 */
    async missVisit(actor, id, { version }) {
      const { record, status } = await open(actor, id, MISS_VISIT, version);
      requireVisitPassed(record.visit, now());
      const updated = await apply(actor, record, MISS_VISIT, {
        set: { status }, detail: { visitAt: record.visit.scheduledAt }, at: timestamp(),
      });
      notify({ event: 'VISIT_MISSED', request: updated });
      return present(updated);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-051 */
    async saveInspection(actor, id, { version, ...input }) {
      const { record } = await open(actor, id, SAVE_INSPECTION, version);
      const inspection = { ...record.inspection, draft: normalizeInspection(record.inspection.items, input) };
      return present(await apply(actor, record, SAVE_INSPECTION, { set: { inspection }, at: timestamp() }));
    },

    /**
     * The file is stored first and removed again when the request changed in the meantime.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-051
     */
    async addInspectionPhoto(actor, id, { version, itemId, bytes }) {
      const { record } = await open(actor, id, CHANGE_PHOTOS, version);
      requirePhotoRoom(record.inspection, itemId);
      const photoId = makeId();
      const photo = { id: photoId, itemId, ...await media.put(photoId, bytes) };
      const inspection = { ...record.inspection, photos: [...record.inspection.photos, photo] };
      try {
        return await present(await write(record, { set: { inspection }, history: null, at: timestamp() }));
      } catch (error) {
        if (error?.code === 'SELL_REQUEST_STATE_CONFLICT') await discard(photo);
        throw error;
      }
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-051 */
    async removeInspectionPhoto(actor, id, photoId, { version }) {
      const { record } = await open(actor, id, CHANGE_PHOTOS, version);
      const photo = record.inspection.photos.find(item => item.id === photoId);
      if (!photo) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      const inspection = { ...record.inspection, photos: record.inspection.photos.filter(item => item !== photo) };
      const updated = await write(record, { set: { inspection }, history: null, at: timestamp() });
      await discard(photo);
      return present(updated);
    },

    async readInspectionPhoto(_actor, id, photoId, size) {
      const photo = (await read(id)).inspection?.photos.find(item => item.id === photoId);
      if (!photo) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return media.read(photo, size);
    },

    /**
     * A new offer clears the previous answer, so the customer has to agree again.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-052
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-053
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-061
     */
    async offer(actor, id, { version, ...input }) {
      const { record, status } = await open(actor, id, OFFER, version);
      const at = timestamp();
      const draft = normalizeInspection(record.inspection.items, { ...input, conclusion: 'PASS' }, { complete: true });
      const offer = buildOffer(record, draft, { offeredBy: person(actor), offeredAt: at });
      const updated = await apply(actor, record, OFFER, {
        set: { status, inspection: { ...record.inspection, draft }, decision: null, purchase: null },
        offer, detail: { offerVersion: offer.version }, at,
      });
      notify({ event: 'OFFERED', request: updated });
      return present(updated);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-054
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-067
     */
    async returnCar(actor, id, { version, reason }) {
      const { record, status } = await open(actor, id, RETURN_CAR, version);
      if (record.status === 'SALE_AGREED') requireRefusedPurchase(record);
      const closedReason = normalizeNote(reason);
      if (!closedReason) throw sellRequestError('REASON_REQUIRED');
      const updated = await apply(actor, record, RETURN_CAR, {
        set: { status, closedReason }, reason: closedReason, at: timestamp(),
      });
      notify({ event: 'RETURNED', request: updated });
      return present(updated);
    },
  };
}
