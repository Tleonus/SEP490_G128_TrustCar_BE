import request from 'supertest';
import { Permissions, ROLE_PERMISSIONS, Roles } from '../src/constants/appConstants.js';
import { setupInspectionHarness } from './helpers/fakeInspectionModels.js';

const h = await setupInspectionHarness();
const api = () => request(h.app);
const BASE = '/api/v1/inspections';
const { INSPECTION_READ: read, INSPECTION_SUBMIT: submit, INSPECTION_ADMIN: manage } = Permissions;
const create = (carId, actor) => api().post(`${BASE}/cars/${carId}/draft`).set('Authorization', actor.auth);
const view = (id, actor) => api().get(`${BASE}/${id}`).set('Authorization', actor.auth);
const sendForApproval = (id, actor) => api().post(`${BASE}/${id}/submit`).set('Authorization', actor.auth).send({ baseRevision: 1 });
const reject = (id, actor) => api().put(`${BASE}/${id}/reject`).set('Authorization', actor.auth)
  .send({ reason: 'Cần bổ sung ảnh kiểm định.' });

beforeEach(() => h.reset());

test('INSPECTOR_STAFF can create, read and submit, and receives 403 on admin routes', async () => {
  const inspector = await h.loginAs('INSPECTOR_STAFF');
  const carId = h.createCar({ fuelType: 'ELECTRIC' });
  const { body } = await create(carId, inspector).expect(201);
  const id = body.data._id;
  expect(body.data).toMatchObject({ status: 'DRAFT', templateKey: 'ELECTRIC' });
  await view(id, inspector).expect(200);
  h.fillDraft(id);
  await sendForApproval(id, inspector).expect(200);
  await reject(id, inspector).expect(403);
  await api().post(`${BASE}/${id}/approve`).set('Authorization', inspector.auth).expect(404);
  // Separation of duties: the inspector's job ends at submit — putting the car
  // on the floor is SALES_STAFF's call, so the route is closed to INSPECTOR_STAFF.
  await api().put(`${BASE}/cars/${carId}/approve-sale`).set('Authorization', inspector.auth).expect(403);
});

test.each(['fallback', 'populated'])('SALES_STAFF plus INSPECTOR_STAFF inherits write via %s roles', async (source) => {
  const actor = await h.loginAs('SALES_STAFF', ['SALES_STAFF', 'INSPECTOR_STAFF']);
  if (source === 'populated') {
    h.setPopulatedRoles(actor.id, {
      SALES_STAFF: ROLE_PERMISSIONS[Roles.SALES_STAFF],
      INSPECTOR_STAFF: ROLE_PERMISSIONS[Roles.INSPECTOR_STAFF],
    });
  }
  const { body } = await create(h.createCar(), actor).expect(201);
  const id = body.data._id;
  await api().patch(`${BASE}/${id}`).set('Authorization', actor.auth).send({
    baseRevision: 1, answers: [{ questionId: 'GASOLINE-G1_BODY_FRAME', value: 'pass' }],
  }).expect(200);
  h.fillDraft(id);
  await sendForApproval(id, actor).expect(200);
});

test('populated permissions govern Sales Staff and do not fall back to the default matrix', async () => {
  const sales = await h.loginAs('SALES_STAFF');
  const inspector = await h.loginAs('INSPECTOR_STAFF');
  const { body } = await create(h.createCar(), inspector).expect(201);
  const id = body.data._id;
  h.fillDraft(id);

  h.setPopulatedRoles(sales.id, { SALES_STAFF: [read] });
  await view(id, sales).expect(403);
  await sendForApproval(id, sales).expect(403);

  h.setPopulatedRoles(sales.id, { SALES_STAFF: [read, submit] });
  await create(h.createCar(), sales).expect(403);
  await api().patch(`${BASE}/${id}`).set('Authorization', sales.auth).send({ baseRevision: 1 }).expect(403);
  await sendForApproval(id, sales).expect(403);
  await reject(id, sales).expect(403);
  expect(h.record(id).status).toBe('DRAFT');
});

test('requires both the MANAGER role and inspection administration permission', async () => {
  const inspector = await h.loginAs('INSPECTOR_STAFF');
  const admin = await h.loginAs('SALES_STAFF', ['SALES_STAFF', 'MANAGER']);
  const { body } = await create(h.createCar(), inspector).expect(201);
  const id = body.data._id;
  h.fillDraft(id);
  Object.assign(h.record(id), { status: 'PENDING_APPROVAL', submittedBy: inspector.id, submittedAt: new Date() });
  h.setPopulatedRoles(inspector.id, { INSPECTOR_STAFF: [read, manage] });
  await reject(id, inspector).expect(403);
  h.setPopulatedRoles(admin.id, { SALES_STAFF: [read], MANAGER: [] });
  await reject(id, admin).expect(403);
  h.setPopulatedRoles(admin.id, { SALES_STAFF: [read], MANAGER: [manage] });
  await reject(id, admin).expect(200);
  expect(h.record(id).status).toBe('DRAFT');
});

test('the previous direct template update is no longer available to Admin', async () => {
  const admin = await h.loginAs('MANAGER');
  const sales = await h.loginAs('SALES_STAFF');
  const url = `${BASE}/form-templates/ELECTRIC`;
  await api().get(url).set('Authorization', sales.auth).expect(403);
  const { body } = await api().get(url).set('Authorization', admin.auth).expect(200);
  await api().put(url).set('Authorization', admin.auth)
    .send({ baseRevision: body.data.revision, groups: body.data.groups }).expect(404);
  expect(h.formAudit).toHaveLength(0);
  expect((await api().get(url).set('Authorization', admin.auth).expect(200)).body.data).toEqual(body.data);
});

test('CUSTOMER cannot read or create inspection records', async () => {
  const customer = await h.loginAs('CUSTOMER');
  await create(h.createCar(), customer).expect(403);
  await view('507f1f77bcf86cd799439011', customer).expect(403);
});
