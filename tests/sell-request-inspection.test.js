import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import {
  agreedRecord, fakeSellRequestCollection, finishedInspection, inspectingRecord, offeredRecord,
} from './helpers/fakeSellRequests.js';

const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const otherInspector = { id: 'inspector-2', name: 'Kiểm định Hai', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const invalid = { code: 'VALIDATION_ERROR', statusCode: 422 };
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };
const forbidden = { code: 'FORBIDDEN', statusCode: 403 };
let repository;
let actions;
let notify;
let media;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const command = (change = {}) => ({ version: 1, ...finishedInspection, ...change });
const photo = (change = {}) => ({ version: 1, itemId: 'ENGINE', bytes: Buffer.from('x'), ...change });

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  media = {
    put: jest.fn(async id => ({ publicId: `private/${id}`, format: 'jpeg' })),
    read: jest.fn(async () => ({ bytes: Buffer.from('x'), contentType: 'image/jpeg' })), remove: jest.fn(async () => {}),
  };
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, inspectionMedia: media, now: () => Date.parse('2026-12-29T04:00:00.000Z'),
    customers: { namesOf: async () => new Map() },
  });
});

describe('draft of the second appraisal', () => {
  test('may be partial and is not sent to the customer', async () => {
    const { id } = await create(inspectingRecord());
    await actions.saveInspection(inspector, id, { version: 1, conclusion: 'FAIL', items: [{ id: 'BRAKE', result: 'FAIL' }] });
    expect(await repository.findById(id)).toMatchObject({
      status: 'INSPECTING', version: 2,
      inspection: { photos: [{ id: 'visit-photo-1' }], draft: { mileage: null, conclusion: 'FAIL', items: [{ result: null }, { result: 'FAIL' }] } },
    });
    expect(notify).not.toHaveBeenCalled();
    await expect(actions.saveInspection(manager, id, { version: 1, items: [] })).rejects.toMatchObject(conflict);
  });

  test('photos are added and removed without filling the history', async () => {
    const record = await create(inspectingRecord());
    await actions.addInspectionPhoto(inspector, record.id, photo());
    const added = await repository.findById(record.id);
    expect(added).toMatchObject({ version: 2, inspection: { photos: [{ id: 'visit-photo-1' }, { itemId: 'ENGINE', format: 'jpeg' }] } });
    expect(added.history).toEqual(record.history);
    await actions.removeInspectionPhoto(inspector, record.id, 'visit-photo-1', { version: 2 });
    expect((await repository.findById(record.id)).inspection.photos).toEqual([added.inspection.photos[1]]);
    expect(media.remove).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'private/visit-photo-1' }));
    await expect(actions.removeInspectionPhoto(inspector, record.id, 'visit-photo-1', { version: 3 })).rejects.toMatchObject({ statusCode: 404 });
    await expect(actions.readInspectionPhoto(sales, record.id, 'visit-photo-1')).rejects.toMatchObject({ statusCode: 404 });
    expect(await actions.readInspectionPhoto(sales, record.id, added.inspection.photos[1].id)).toMatchObject({ contentType: 'image/jpeg' });
  });

  test('the photo limit is checked before anything is stored', async () => {
    const base = inspectingRecord();
    const photos = ['a', 'b', 'c'].map(id => ({ id, itemId: 'ENGINE' }));
    const { id } = await create({ ...base, inspection: { ...base.inspection, photos } });
    await expect(actions.addInspectionPhoto(inspector, id, photo())).rejects.toMatchObject(invalid);
    await expect(actions.addInspectionPhoto(inspector, id, photo({ itemId: 'other' }))).rejects.toMatchObject(invalid);
    expect(media.put).not.toHaveBeenCalled();
  });

  test('a stored file is removed when the request changed during the upload', async () => {
    const { id } = await create(inspectingRecord());
    media.put.mockImplementationOnce(async photoId => {
      await actions.saveInspection(manager, id, { version: 1, items: [] });
      return { publicId: `private/${photoId}`, format: 'jpeg' };
    });
    await expect(actions.addInspectionPhoto(inspector, id, photo())).rejects.toMatchObject(conflict);
    expect(media.remove).toHaveBeenCalledTimes(1);
    expect((await repository.findById(id)).inspection.photos).toHaveLength(1);
  });

  test('a storage failure on removal still takes the photo off', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    media.remove.mockRejectedValue(new Error('down'));
    const { id } = await create(inspectingRecord());
    await expect(actions.removeInspectionPhoto(inspector, id, 'visit-photo-1', { version: 1 })).resolves.toMatchObject({ version: 2 });
    log.mockRestore();
  });
});

describe('offering a price', () => {
  test('stores version 1 with the photos and tells the customer', async () => {
    const { id } = await create(inspectingRecord());
    expect(await actions.offer(inspector, id, command())).toMatchObject({ status: 'OFFERED' });
    expect(await repository.findById(id)).toMatchObject({
      offers: [{ version: 1, priceVnd: 425000000, mileage: 42000, photoIds: ['visit-photo-1'], offeredBy: { id: inspector.id }, items: [{ label: 'Động cơ' }, { note: 'Mòn má phanh' }] }],
      inspection: { draft: { conclusion: 'PASS' } }, decision: null, purchase: null,
    });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ event: 'OFFERED' }));
  });

  test.each([['OFFERED', offeredRecord], ['SALE_AGREED', agreedRecord]])('a new price from %s needs a new answer', async (_status, make) => {
    const first = await create(make());
    await actions.offer(manager, first.id, command({ priceVnd: 400000000 }));
    const record = await repository.findById(first.id);
    expect(record).toMatchObject({ status: 'OFFERED', decision: null, purchase: null, offers: [first.offers[0], { version: 2, priceVnd: 400000000 }] });
  });

  test.each([
    ['a missing result', { items: finishedInspection.items.slice(1) }], ['no mileage', { mileage: null }], ['no price', { priceVnd: null }],
    ['an unexplained failure', { items: finishedInspection.items.map(item => ({ ...item, note: '' })) }],
  ])('is refused with %s', async (_name, change) => {
    const record = await create(inspectingRecord());
    await expect(actions.offer(inspector, record.id, command(change))).rejects.toMatchObject(invalid);
    expect(await repository.findById(record.id)).toEqual(record);
    expect(notify).not.toHaveBeenCalled();
  });

  test('photos are fixed once an offer was sent', async () => {
    const { id } = await create(offeredRecord());
    await expect(actions.addInspectionPhoto(inspector, id, photo())).rejects.toMatchObject(conflict);
    await expect(actions.removeInspectionPhoto(inspector, id, 'visit-photo-1', { version: 1 })).rejects.toMatchObject(conflict);
  });
});

describe('giving the car back', () => {
  test('needs a reason the customer can read', async () => {
    const { id } = await create(inspectingRecord());
    await expect(actions.returnCar(inspector, id, { version: 1, reason: ' ' })).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    expect(await actions.returnCar(inspector, id, { version: 1, reason: 'Khung xe đã cắt nối' })).toMatchObject({ status: 'RETURNED', closedReason: 'Khung xe đã cắt nối' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ event: 'RETURNED' }));
    await expect(actions.offer(manager, id, command({ version: 2 }))).rejects.toMatchObject(conflict);
  });

  test('after the customer agreed, only once the Manager refused', async () => {
    const { id } = await create(agreedRecord());
    await expect(actions.returnCar(inspector, id, { version: 1, reason: 'x' })).rejects.toMatchObject(conflict);
    const refused = await create({ ...agreedRecord({ purchase: { status: 'REJECTED', offerVersion: 1 } }), requestRef: 'ref-2', input: { assessmentId: 'a2' } });
    await expect(actions.returnCar(inspector, refused.id, { version: 1, reason: 'x' })).resolves.toMatchObject({ status: 'RETURNED' });
  });
});

test.each([['another inspector', otherInspector], ['sales', sales]])('%s can change nothing', async (_name, actor) => {
  const record = await create(inspectingRecord());
  const calls = [
    actions.saveInspection(actor, record.id, command()), actions.offer(actor, record.id, command()), actions.addInspectionPhoto(actor, record.id, photo()),
    actions.removeInspectionPhoto(actor, record.id, 'visit-photo-1', { version: 1 }), actions.returnCar(actor, record.id, { version: 1, reason: 'x' }),
  ];
  for (const call of calls) await expect(call).rejects.toMatchObject(forbidden);
  expect(await repository.findById(record.id)).toEqual(record);
  expect(media.put).not.toHaveBeenCalled();
});
