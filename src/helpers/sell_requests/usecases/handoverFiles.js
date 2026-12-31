/**
 * @file helpers/sell_requests/usecases/handoverFiles.js
 * @description Photos of the car taken at the handover, the data of the printed record, and scans
 * of the signed paper. A file that belongs to a version already sent is never deleted.
 */

import { randomUUID } from 'node:crypto';
import { isDeliveryRequest, normalizeHandover, requireHandoverPageRoom, requireHandoverPhotoRoom } from '../domain/handover.js';
import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { printableHandover } from '../handoverViews.js';

const { CHANGE_HANDOVER_FILES } = SellRequestAction;

/**
 * @param {{ tools: object, media: { put: Function, read: Function, remove: Function },
 *   pageMedia: { put: Function, read: Function, remove: Function }, now: () => number, makeId?: () => string }} ports
 */
export function createHandoverFiles({ tools, media, pageMedia, now, makeId = randomUUID }) {
  const { readFor, seesHandover, handlesHandover, present, openHandover, write, timestamp } = tools;

  const discard = (store, file) => store.remove(file)
    .catch(() => console.error(`Handover file ${file.id} was not deleted from storage.`));

  /** The file is stored first and removed again when the request changed in the meantime. */
  async function add(actor, record, { list, store, bytes, extra = {} }) {
    const fileId = makeId();
    const file = { id: fileId, ...extra, ...await store.put(fileId, bytes) };
    const handover = { ...record.handover, [list]: [...record.handover[list], file] };
    try {
      return await present(await write(record, { set: { handover }, history: null, at: timestamp() }), actor);
    } catch (error) {
      if (error?.code === 'SELL_REQUEST_STATE_CONFLICT') await discard(store, file);
      throw error;
    }
  }

  async function remove(actor, record, { list, store, fileId }) {
    const file = record.handover[list].find(item => item.id === fileId);
    if (!file) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    const handover = { ...record.handover, [list]: record.handover[list].filter(item => item !== file) };
    const updated = await write(record, { set: { handover }, history: null, at: timestamp() });
    const sent = record.handover.versions.some(version => version[list].some(item => item.id === fileId));
    if (!sent) await discard(store, file);
    return present(updated, actor);
  }

  async function readFile(actor, id, { list, store, fileId, size }) {
    const record = await readFor(actor, id);
    if (!seesHandover(actor, record)) throw sellRequestError('FORBIDDEN');
    const holders = record.handover ? [record.handover, ...record.handover.versions] : [];
    const file = holders.flatMap(holder => holder[list]).find(item => item.id === fileId);
    if (!file) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return store.read(file, size);
  }

  const actions = {
    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-101 */
    async addHandoverPhoto(actor, id, { version, itemId, bytes }) {
      const { record } = await openHandover(actor, id, CHANGE_HANDOVER_FILES, version);
      requireHandoverPhotoRoom(record.handover, itemId);
      return add(actor, record, { list: 'photos', store: media, bytes, extra: { itemId } });
    },

    async removeHandoverPhoto(actor, id, fileId, { version }) {
      const { record } = await openHandover(actor, id, CHANGE_HANDOVER_FILES, version);
      return remove(actor, record, { list: 'photos', store: media, fileId });
    },

    readHandoverPhoto: (actor, id, fileId, size) => readFile(actor, id, { list: 'photos', store: media, fileId, size }),

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-103 */
    async printHandover(actor, id) {
      const record = await readFor(actor, id);
      if (!handlesHandover(actor, record)) throw sellRequestError('FORBIDDEN');
      if (!record.handover || !isDeliveryRequest(record)) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
      return printableHandover(record, now());
    },

    /** There is nothing to sign until the record can be printed. */
    async addHandoverPage(actor, id, { version, bytes }) {
      const { record } = await openHandover(actor, id, CHANGE_HANDOVER_FILES, version);
      normalizeHandover(record, record.handover.draft, { now: now(), complete: true });
      requireHandoverPageRoom(record.handover);
      return add(actor, record, { list: 'pages', store: pageMedia, bytes });
    },

    async removeHandoverPage(actor, id, fileId, { version }) {
      const { record } = await openHandover(actor, id, CHANGE_HANDOVER_FILES, version);
      return remove(actor, record, { list: 'pages', store: pageMedia, fileId });
    },

    readHandoverPage: (actor, id, fileId, size) => readFile(actor, id, { list: 'pages', store: pageMedia, fileId, size }),
  };

  return { actions, discardPages: pages => Promise.all(pages.map(page => discard(pageMedia, page))) };
}
