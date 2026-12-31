import { describe, expect, jest, test } from '@jest/globals';
import { getDefaultBaseSettings } from '../src/config/baseSettings.js';
import { buildDelay, findInspectionDueAt } from '../src/helpers/sell_requests/domain/inspectionDeadline.js';
import { isOverdue } from '../src/helpers/sell_requests/domain/reviewDeadline.js';
import { CUSTOMER, inspecting, now, sellRequestApi, STAFF, visitAt } from './helpers/sellRequestApi.js';

const invalid = expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 422, errors: ['resultDate'] });
const { businessHours } = getDefaultBaseSettings(); // Monday to Saturday, 08:00 to 20:00
const closesAt = '2026-12-29T13:00:00.000Z';
const delay = change => ({ reason: 'Cần đo máy sâu hơn', resultDate: '2026-12-31', carStays: true, ...change });

describe('deadline of the second appraisal', () => {
  test('is the closing time of the day the car arrived, and empty when it cannot be known', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(await findInspectionDueAt(Date.parse(visitAt), async () => businessHours)).toBe(closesAt);
    expect(await findInspectionDueAt(Date.parse('2027-01-03T10:00:00+07:00'), async () => businessHours)).toBeNull();
    expect(await findInspectionDueAt(Date.parse(visitAt), async () => { throw new Error('down'); })).toBeNull();
    log.mockRestore();
  });

  test('is only late while the car is being checked', () => {
    const record = status => ({ status, inspection: { dueAt: closesAt } });
    const after = Date.parse(closesAt) + 1;
    expect(isOverdue(record('INSPECTING'), after)).toBe(true);
    expect(isOverdue(record('INSPECTING'), after - 1)).toBe(false);
    expect(isOverdue(record('OFFERED'), after)).toBe(false);
    expect(isOverdue({ status: 'INSPECTING', inspection: {} }, after)).toBe(false);
  });

  test('moves to the closing time of an open day, one to fourteen days ahead', () => {
    const at = { now: Date.parse('2026-12-29T22:00:00+07:00'), businessHours };
    expect(buildDelay(delay({ resultDate: '2026-12-30' }), at)).toEqual({
      dueAt: '2026-12-30T13:00:00.000Z', delay: { reason: 'Cần đo máy sâu hơn', carStays: true, at: '2026-12-29T15:00:00.000Z' },
    });
    expect(buildDelay(delay({ resultDate: '2027-01-12' }), at).dueAt).toBe('2027-01-12T13:00:00.000Z');
    for (const resultDate of ['2026-12-29', '2026-12-28', '2027-01-13', '2027-01-03', '2026-02-31']) {
      expect(() => buildDelay(delay({ resultDate }), at)).toThrow(invalid);
    }
    expect(() => buildDelay(delay({ reason: ' ' }), at)).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
  });
});

test('staff tell the customer about a later result, and the request is late only after that day', async () => {
  const notify = jest.fn();
  const api = sellRequestApi({ notify });
  const id = await inspecting(api);
  const url = `${STAFF}/${id}/inspection/delay`;
  const staffView = async () => (await api.as('manager').get(`${STAFF}/${id}`)).body.data;
  expect(await staffView()).toMatchObject({ inspectionDueAt: closesAt, inspectionDelay: null, overdue: false });
  api.setClock('2026-12-29T13:00:01.000Z');
  expect((await staffView()).overdue).toBe(true);

  for (const [user, body, status] of [
    ['inspector', delay({ reason: null }), 422], ['inspector', delay({ resultDate: '2026-12-29' }), 422], ['inspector', delay({ carStays: undefined }), 422],
    ['otherInspector', delay(), 403], ['sales', delay(), 403],
  ]) expect((await api.as(user).post(url, { version: 5, ...body })).status).toBe(status);

  expect((await api.as('inspector').post(url, { version: 5, ...delay() })).body.data).toMatchObject({
    status: 'INSPECTING', version: 6, inspectionDueAt: '2026-12-31T13:00:00.000Z', overdue: false,
  });
  const { body } = await api.as('customer').get(`${CUSTOMER}/${id}`);
  expect(body.data).toMatchObject({
    inspectionDueAt: '2026-12-31T13:00:00.000Z', inspectionDelay: { reason: 'Cần đo máy sâu hơn', carStays: true, at: '2026-12-29T13:00:01.000Z' },
  });
  expect(JSON.stringify(body)).not.toContain('Kiểm định Một');
  expect(notify.mock.lastCall[0].event).toBe('INSPECTION_DELAYED');
  expect((await api.as('customer').get(`${CUSTOMER}/notifications`)).body.data.items[0]).toMatchObject({ event: 'DELAY_INSPECTION' });
});

test('a visit has to leave two hours before closing', async () => {
  const api = sellRequestApi();
  const { id } = await api.submit();
  await api.as('inspector').post(`${STAFF}/${id}/claim`, { version: 1 });
  const { review } = await import('./helpers/sellRequestApi.js');
  await api.as('inspector').post(`${STAFF}/${id}/quote`, review(2));
  const accept = time => api.as('customer').post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt: `2026-12-29T${time}:00+07:00` });
  expect(new Date(now).toISOString()).toContain('2026-12-28');
  expect((await accept('18:30')).status).toBe(422);
  expect((await accept('18:00')).status).toBe(200);
});
