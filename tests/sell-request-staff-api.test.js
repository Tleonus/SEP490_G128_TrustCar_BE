import { describe, expect, test } from '@jest/globals';
import { review, sellRequestApi, STAFF, users } from './helpers/sellRequestApi.js';

describe('staff sell-request API', () => {
  test('lists newest first with filters and paging', async () => {
    const api = sellRequestApi();
    const first = await api.submit();
    await api.submit('ref-2', 'assessment-2');
    await api.as('inspector').post(`${STAFF}/${first.id}/claim`, { version: 1 });
    const inspector = api.as('inspector');
    const all = await inspector.get(STAFF);
    expect(all.body).toMatchObject({ meta: { total: 2, limit: 20 }, data: [{ customerName: 'Khách Một' }, {}] });
    expect(all.text).not.toMatch(/0900000001|400000001/);
    expect((await inspector.get(`${STAFF}?mine=true`)).body.data.map(item => item.id)).toEqual([first.id]);
    expect((await inspector.get(`${STAFF}?status=SUBMITTED`)).body.meta.total).toBe(1);
    for (const query of ['status=NEW', 'limit=51', 'page=0', 'owner=1']) {
      expect((await inspector.get(`${STAFF}?${query}`)).status).toBe(422);
    }
  });

  test('claims, saves a draft, quotes twice and hands over', async () => {
    const api = sellRequestApi();
    const { id } = await api.submit();
    const inspector = api.as('inspector');
    const claimed = await inspector.post(`${STAFF}/${id}/claim`, { version: 1 });
    expect(claimed.body.data).toMatchObject({ status: 'IN_REVIEW', assignee: { name: 'Kiểm định Một' } });
    const again = await api.as('otherInspector').post(`${STAFF}/${id}/claim`, { version: 1 });
    expect([again.status, again.body.code]).toEqual([409, 'SELL_REQUEST_STATE_CONFLICT']);
    const saved = await inspector.put(`${STAFF}/${id}/review`, { version: 2, checklist: [], range: { minVnd: null, maxVnd: 5 } });
    expect(saved.body.data.draft).toEqual({ checklist: [], note: null, range: { minVnd: null, maxVnd: 5 } });
    const incomplete = await inspector.post(`${STAFF}/${id}/quote`, { ...review(3), checklist: [] });
    expect([incomplete.status, incomplete.body.code]).toEqual([422, 'VALIDATION_ERROR']);
    expect((await inspector.post(`${STAFF}/${id}/quote`, review(3))).body.data).toMatchObject({ status: 'QUOTED', version: 4 });
    expect((await inspector.post(`${STAFF}/${id}/quote`, review(4))).body.data.quotes.map(quote => quote.version)).toEqual([1, 2]);
    const moved = await api.as('manager').patch(`${STAFF}/${id}/assignee`, { version: 5, assigneeId: users.otherInspector.id });
    expect(moved.body.data).toMatchObject({ status: 'QUOTED', assignee: { name: 'Kiểm định Hai' } });
    const refused = await api.as('manager').patch(`${STAFF}/${id}/assignee`, { version: 6, assigneeId: users.sales.id });
    expect([refused.status, refused.body.code]).toEqual([422, 'VALIDATION_ERROR']);
  });

  test('rejects with a reason only', async () => {
    const api = sellRequestApi();
    const { id } = await api.submit();
    await api.as('inspector').post(`${STAFF}/${id}/claim`, { version: 1 });
    const missing = await api.as('inspector').post(`${STAFF}/${id}/reject`, { version: 2 });
    expect([missing.status, missing.body.code]).toEqual([422, 'REASON_REQUIRED']);
    const rejected = await api.as('inspector').post(`${STAFF}/${id}/reject`, { version: 2, reason: 'Xe ngập nước' });
    expect(rejected.body.data).toMatchObject({ status: 'REJECTED', closedReason: 'Xe ngập nước' });
  });

  test('staff get photos by item in form order and the optional items not sent, without a verdict', async () => {
    const api = sellRequestApi();
    const { id } = await api.submit();
    const { assessment } = (await api.as('inspector').get(`${STAFF}/${id}`)).body.data;
    expect(assessment.evidence).toHaveLength(10);
    expect(assessment.evidence[0]).toEqual({ id: 'file-photo_front', fieldId: 'photo_front', label: 'Đầu xe' });
    expect(assessment.photosNotSent).toHaveLength(8);
    expect(assessment.photosNotSent[0]).toEqual({ id: 'photo_damage', label: 'Chỗ trầy, móp hoặc hư hỏng' });
    expect(JSON.stringify(assessment)).not.toMatch(/tai nạn|ngập|private/i);
  });

  test('streams a private photo and hides unknown ones', async () => {
    const api = sellRequestApi();
    const { id } = await api.submit();
    const photo = await api.as('sales').get(`${STAFF}/${id}/evidence/file-photo_front`);
    expect([photo.status, photo.headers['content-type'], photo.headers['x-content-type-options']]).toEqual([200, 'image/png', 'nosniff']);
    expect((await api.as('sales').get(`${STAFF}/${id}/evidence/photo-2`)).status).toBe(404);
  });
});
