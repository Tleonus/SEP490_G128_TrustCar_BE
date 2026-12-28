import { beforeEach, describe, expect, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection } from './helpers/fakeSellRequests.js';
import { contractTerms, showroom } from './helpers/contractRecords.js';
import { handoverContent, readyRecord, reviewRecord } from './helpers/handoverRecords.js';

const delivery = { id: 'delivery-1', name: 'Giao nhận', roles: ['DELIVERY_STAFF'] };
const otherDelivery = { id: 'delivery-2', name: 'Giao nhận Hai', roles: ['DELIVERY_STAFF'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const otherSales = { id: 'sales-2', name: 'Bán hàng Hai', roles: ['SALES_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const code = value => ({ code: value });
const bytes = Buffer.from('png');
let repository;
let actions;
let photos;
let pages;

const store = files => ({
  put: async id => { files.add(id); return { publicId: `private/${id}`, format: 'png' }; },
  read: async ({ id }) => ({ bytes: Buffer.from(id), contentType: 'image/png' }), remove: async ({ id }) => { files.delete(id); },
});
const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  photos = new Set(['photo-KEYS']);
  pages = new Set(['hpage-1']);
  actions = createStaffSellRequestActions({
    sellRequests: repository, now: () => Date.parse('2026-12-30T04:00:00.000Z'), customers: { namesOf: async () => new Map() },
    handoverMedia: store(photos), handoverPageMedia: store(pages),
  });
});

describe('photos of the car', () => {
  test('are added and removed without a history entry and without touching the signed pages', async () => {
    const { id, history } = await create(readyRecord());
    const { handover } = await actions.addHandoverPhoto(delivery, id, { version: 1, itemId: 'DAMAGE', bytes });
    expect(handover.photos.at(-1)).toEqual({ id: expect.any(String), itemId: 'DAMAGE' });
    expect(handover.pages).toHaveLength(1);
    await actions.removeHandoverPhoto(delivery, id, 'photo-KEYS', { version: 2 });
    expect(photos.has('photo-KEYS')).toBe(false);
    expect((await repository.findById(id)).history).toEqual(history);
    await expect(actions.removeHandoverPhoto(delivery, id, 'photo-KEYS', { version: 3 })).rejects.toMatchObject(code('SELL_REQUEST_NOT_FOUND'));
    await expect(actions.addHandoverPhoto(delivery, id, { version: 3, itemId: 'ROOF', bytes })).rejects.toMatchObject(code('VALIDATION_ERROR'));
  });

  test('a file that lost the race is deleted again', async () => {
    const { id } = await create(readyRecord());
    const results = await Promise.allSettled([1, 2].map(() => actions.addHandoverPhoto(delivery, id, { version: 1, itemId: 'DAMAGE', bytes })));
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(photos.size).toBe(2);
  });

  test('removing one that was already sent keeps the file of that version', async () => {
    const { id } = await create(reviewRecord());
    await actions.rejectHandover(manager, id, { version: 1, reason: 'Ảnh mờ' });
    await actions.removeHandoverPhoto(delivery, id, 'photo-KEYS', { version: 2 });
    expect(photos.has('photo-KEYS')).toBe(true);
    expect((await actions.readHandoverPhoto(manager, id, 'photo-KEYS')).bytes.toString()).toBe('photo-KEYS');
  });

  test('delivery staff, the contract handler and managers read them; only the receiver changes them', async () => {
    const { id } = await create(readyRecord());
    for (const actor of [delivery, otherDelivery, sales, manager]) {
      expect((await actions.readHandoverPhoto(actor, id, 'photo-FRONT')).bytes.toString()).toBe('photo-FRONT');
      expect((await actions.readHandoverPage(actor, id, 'hpage-1')).bytes.toString()).toBe('hpage-1');
    }
    await expect(actions.readHandoverPhoto(otherSales, id, 'photo-FRONT')).rejects.toMatchObject(code('FORBIDDEN'));
    for (const actor of [otherDelivery, sales]) {
      await expect(actions.addHandoverPhoto(actor, id, { version: 1, itemId: 'DAMAGE', bytes })).rejects.toMatchObject(code('FORBIDDEN'));
    }
  });
});

describe('printing and signed pages', () => {
  test('prints a complete draft under its next number, with the showroom of the contract', async () => {
    const { id, code: requestCode } = await create(readyRecord());
    const { make, model, variant, year, color, ownerName, ownerPhone } = contractTerms;
    expect(await actions.printHandover(delivery, id)).toEqual({
      code: requestCode, version: 1, contractVersion: 1, content: handoverContent, showroom,
      car: { make, model, variant, year, color }, owner: { name: ownerName, phone: ownerPhone },
    });
    for (const actor of [otherDelivery, sales]) await expect(actions.printHandover(actor, id)).rejects.toMatchObject(code('FORBIDDEN'));
  });

  test('an unfinished draft cannot be printed or signed', async () => {
    const { id } = await create(readyRecord({ content: { vin: null }, pages: [] }));
    await expect(actions.printHandover(delivery, id)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', errors: ['vin'] });
    await expect(actions.addHandoverPage(delivery, id, { version: 1, bytes })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', errors: ['vin'] });
    expect(pages.size).toBe(1);
  });

  test('five pages at most, kept apart from the photos', async () => {
    const { id } = await create(readyRecord());
    for (const version of [1, 2, 3, 4]) await actions.addHandoverPage(delivery, id, { version, bytes });
    await expect(actions.addHandoverPage(delivery, id, { version: 5, bytes })).rejects.toMatchObject(code('VALIDATION_ERROR'));
    expect([pages.size, photos.size]).toEqual([5, 1]);
    await actions.removeHandoverPage(delivery, id, 'hpage-1', { version: 5 });
    expect(pages.has('hpage-1')).toBe(false);
  });

  test('a sent record prints its own number', async () => {
    const { id } = await create(reviewRecord());
    expect(await actions.printHandover(delivery, id)).toMatchObject({ version: 1, content: handoverContent });
  });
});
