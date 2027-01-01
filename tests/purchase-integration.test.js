/**
 * @file purchase-integration.test.js
 * @description The whole purchase flow through the real APIs, services and a local MongoDB with
 * transactions. Skipped without PURCHASE_TEST_MONGODB_URI, see helpers/purchaseDatabase.js.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (AC-01 – AC-08, AC-10)
 */

import { jest } from '@jest/globals';
import Appointment from '../src/app/appointments/model.js';
import Car from '../src/app/cars/model.js';
import Deposit from '../src/app/deposits/model.js';
import { updateCarStatus } from '../src/app/cars/service.js';
import { cancelDeposit, confirmDepositPayment, createDeposit, createVnpayPaymentIntent, expireDeposit, refundDeposit } from '../src/app/deposits/service.js';
import { handleVnpayIpn } from '../src/app/vnpay/service.js';
import { rescheduleVisitAsStaff } from '../src/helpers/appointments/appointmentRescheduleService.js';
import { reconcileOpenAppointments } from '../src/helpers/appointments/appointmentReconcileService.js';
import { cancelMyVisit } from '../src/app/customer_appointments/service.js';
import { getPurchaseParts } from '../src/app/customer_purchase_requests/service.js';
import { createStaffPurchaseActions } from '../src/helpers/purchase_requests/usecases/staffActions.js';
import { signParams } from '../src/helpers/vnpay/vnpayService.js';
import { CUSTOMER, hasLocalDatabase, openPurchaseDatabase, STAFF, visitTime } from './helpers/purchaseDatabase.js';

const suite = hasLocalDatabase ? describe : describe.skip;
jest.setTimeout(30000);
const SECRET = 'TESTSECRET';

suite('purchase requests on MongoDB', () => {
  let api;
  let carId;
  const count = name => api.db.collection(name).countDocuments();
  const submit = (user = 'an', extra = {}) => api.as(user).post(CUSTOMER, api.submission(carId, extra));
  const read = async (id, user = 'an') => (await api.as(user).get(`${CUSTOMER}/${id}`)).body.data;
  const user = key => ({ _id: api.people[key]._id, roleName: api.people[key].roleName, customer: api.people[key].customer });

  /** A confirmed request of the customer, as the customer sees it. */
  async function offered(who = 'an', extra = {}) {
    const { body } = await submit(who, extra);
    const confirmed = await api.as('manager').post(`${STAFF}/${body.data.id}/confirm`, { version: body.data.version });
    expect(confirmed.status).toBe(200);
    return read(body.data.id, who);
  }
  const depositBody = (request, extra = {}) => ({
    version: request.version, policyVersion: request.policy.version, amountVnd: request.policy.suggestedAmountVnd, paymentProvider: 'MANUAL', ...extra,
  });
  const startDeposit = (request, who = 'an', extra = {}) => api.as(who).post(`${CUSTOMER}/${request.id}/deposit`, depositBody(request, extra));
  async function paid(who = 'an') {
    const pending = (await startDeposit(await offered(who), who)).body.data;
    await confirmDepositPayment({ user: user('manager'), depositId: pending.deposit.id, paymentReference: 'FT-1' });
    return read(pending.id, who);
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      VNPAY_TMN_CODE: 'TMN', VNPAY_HASH_SECRET: SECRET, VNPAY_RETURN_URL: 'http://localhost/return', VNPAY_TIMEOUT_MINUTES: '15',
    });
    api = await openPurchaseDatabase();
    await api.setUp();
  });
  afterAll(() => api?.close());
  beforeEach(async () => { await api.reset(); carId = await api.addCar(); });

  describe('submitting (AC-01)', () => {
    it('creates one request and one visit for the car, with the car as it was', async () => {
      const { status, body } = await submit();
      expect(status).toBe(201);
      const row = await Appointment.findOne({}).lean();
      expect(body.data).toMatchObject({
        status: 'SUBMITTED', contactPhone: '0900000001', car: { title: 'Mazda CX-5 2022', priceVnd: 700000000 },
        visit: { appointmentId: String(row._id) }, handler: { id: String(row.assignedTo) },
      });
      expect(body.data.code).toMatch(/^MX-[A-Z2-9]{8}$/);
      expect([await count('purchase_requests'), await count('appointments'), row.status]).toEqual([1, 1, 'PENDING']);
    });

    it('sent twice returns the first request; changed content is refused', async () => {
      const content = api.submission(carId);
      const first = await api.as('an').post(CUSTOMER, content);
      const again = await api.as('an').post(CUSTOMER, content);
      expect([again.status, again.body.data.id]).toEqual([200, first.body.data.id]);
      const changed = await api.as('an').post(CUSTOMER, { ...content, note: 'Khác' });
      expect(changed.body.code).toBe('PURCHASE_REFERENCE_CONFLICT');
      expect(await count('appointments')).toBe(1);
    });

    it('sent twice at the same moment still makes one request and one visit', async () => {
      const content = api.submission(carId);
      const answers = await Promise.all([1, 2, 3].map(() => api.as('an').post(CUSTOMER, content)));
      expect(new Set(answers.map(({ body }) => body.data?.id)).size).toBe(1);
      expect([await count('purchase_requests'), await count('appointments')]).toEqual([1, 1]);
    });

    it('a second open request for the car is refused and leaves no visit behind', async () => {
      const { body } = await submit();
      // The visit is gone from the first request, so the second one tries to book its own.
      await Appointment.collection.updateOne({}, { $set: { status: 'COMPLETED', holdsCar: false }, $unset: { visitSeat: '' } });
      expect((await submit('an', { scheduledAt: visitTime(3) })).body.code).toBe('PURCHASE_ALREADY_OPEN');
      expect([await count('appointments'), await count('purchase_requests')]).toEqual([1, 1]);
      expect(body.data.status).toBe('SUBMITTED');
    });

    it('uses the open visit of the car instead of booking another (REQ-003)', async () => {
      const first = (await submit()).body.data;
      await api.db.collection('purchase_requests').deleteMany({});
      const { body } = await submit('an', { scheduledAt: null });
      expect(body.data.visit).toEqual(first.visit);
      expect(await count('appointments')).toBe(1);
    });

    it('a car that is not for sale is refused (REQ-006)', async () => {
      carId = await api.addCar({ status: 'RESERVED' });
      expect((await submit()).status).toBe(409);
      expect([await count('appointments'), await count('purchase_requests')]).toEqual([0, 0]);
    });

    it('stops after ten requests in 24 hours (NFR-004)', async () => {
      const { ownerId } = await (await submit(), api.db.collection('purchase_requests').findOne({}));
      const rows = Array.from({ length: 9 }, (_, index) => ({ _id: `old-${index}`, ownerId, code: `MX-${index}`, open: false, createdAt: new Date().toISOString() }));
      await api.db.collection('purchase_requests').insertMany(rows);
      carId = await api.addCar();
      expect((await submit()).status).toBe(429);
    });
  });

  describe('staff (AC-02, AC-10)', () => {
    it('confirming changes the request and the visit and sends one e-mail', async () => {
      const request = await offered();
      expect(request.status).toBe('DEPOSIT_OFFERED');
      expect((await Appointment.findOne({}).lean()).status).toBe('CONFIRMED');
      await api.settleMail();
      expect(api.mails.map(({ to }) => to)).toEqual(['an@example.com']);
    });

    it('another salesperson can neither read nor confirm it', async () => {
      const { id, version, handler } = (await submit()).body.data;
      const stranger = ['sales', 'sales2', 'sales3'].find(key => String(api.people[key]._id) !== handler.id);
      expect((await api.as(stranger).get(`${STAFF}/${id}`)).status).toBe(403);
      expect((await api.as(stranger).post(`${STAFF}/${id}/confirm`, { version })).status).toBe(403);
      expect((await api.as(stranger).get(STAFF)).body.data).toEqual([]);
      expect((await api.as('manager').get(STAFF)).body.data).toHaveLength(1);
      expect((await api.as('binh').get(`${CUSTOMER}/${id}`)).status).toBe(404);
    });

    it('a Manager hands over the request and the visit together (REQ-012)', async () => {
      const { id, version, handler } = (await submit()).body.data;
      const next = ['sales', 'sales2', 'sales3'].find(key => String(api.people[key]._id) !== handler.id);
      const assigneeId = String(api.people[next]._id);
      const { status, body } = await api.as('manager').patch(`${STAFF}/${id}/assignee`, { version, assigneeId });
      expect([status, body.data?.handler?.id]).toEqual([200, assigneeId]);
      expect(String((await Appointment.findOne({}).lean()).assignedTo)).toBe(assigneeId);
    });

    it('cancelling needs a reason and closes the visit too (REQ-010)', async () => {
      const { id, version } = (await submit()).body.data;
      expect((await api.as('manager').post(`${STAFF}/${id}/cancel`, { version })).status).toBe(422);
      const { body } = await api.as('manager').post(`${STAFF}/${id}/cancel`, { version, reason: 'Khách đổi ý' });
      expect(body.data.status).toBe('CANCELLED');
      expect((await Appointment.findOne({}).lean()).status).toBe('CANCELLED');
    });

    it('creates a confirmed request for a customer (REQ-035)', async () => {
      const customerId = String(api.people.an.customer);
      const { status, body } = await api.as('sales').post(STAFF, { ...api.submission(carId), customerId });
      expect([status, body.data.status, body.data.createdByStaff]).toEqual([201, 'DEPOSIT_OFFERED', true]);
      expect(body.data.customer.fullName).toBe('Khách An');
      expect((await Appointment.findOne({}).lean()).status).toBe('CONFIRMED');
      expect((await read(body.data.id)).policy.version).toMatch(/^[0-9a-f]{64}$/);
    });

    it('records a deposit only with the slip the customer signed (REQ-036)', async () => {
      const request = await offered();
      const answer = await api.as('manager').post(`${STAFF}/${request.id}/deposit`, depositBody(request));
      expect(answer.body.code).toBe('POLICY_SLIP_REQUIRED');
      const slip = { id: 'slip-1', publicId: 'p', format: 'png', policyVersion: request.policy.version, uploadedAt: new Date().toISOString(), uploadedBy: 'x' };
      await api.db.collection('purchase_requests').updateOne({ _id: request.id }, { $push: { policySlips: slip } });
      const { status } = await api.as('manager').post(`${STAFF}/${request.id}/deposit`, depositBody(request));
      const deposit = await Deposit.findOne({}).lean();
      expect(status).toBe(200);
      expect(String(deposit.userId)).toBe(String(api.people.an._id));
      expect(deposit.agreement).toMatchObject({ channel: 'SIGNED_SLIP', slipId: 'slip-1' });
    });
  });

  describe('deposit (AC-03, AC-04)', () => {
    it('stores the policy word for word and holds the car', async () => {
      const request = await offered();
      const { status, body } = await startDeposit(request);
      expect([status, body.data.status, body.data.depositState]).toEqual([200, 'DEPOSIT_PENDING', 'PENDING']);
      expect(body.data.policy).toMatchObject({ version: request.policy.version, intact: true, channel: 'ONLINE', cases: request.policy.cases });
      expect((await Car.findById(carId).lean()).status).toBe('RESERVED');
      const deposit = await Deposit.findOne({}).lean();
      expect(deposit.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(24 * 3600000);
    });

    it('is refused after the price changed, and without a request', async () => {
      const request = await offered();
      await Car.collection.updateOne({}, { $set: { price: 710000000 } });
      expect((await startDeposit(request)).body.code).toBe('DEPOSIT_POLICY_CHANGED');
      await expect(createDeposit({ user: user('an'), carId, depositAmount: 7000000 })).rejects.toMatchObject({ code: 'PURCHASE_REQUIRED' });
      expect(await count('deposits')).toBe(0);
    });

    it('is refused when the visit is more than 7 days away (REQ-038)', async () => {
      expect((await startDeposit(await offered('an', { scheduledAt: visitTime(9) }))).body.code).toBe('VISIT_TOO_FAR_FOR_DEPOSIT');
    });

    it('two customers at the same moment: one gets the car (NFR-003)', async () => {
      const [a, b] = [await offered('an'), await offered('binh', { scheduledAt: visitTime(3) })];
      const answers = await Promise.all([startDeposit(a, 'an'), startDeposit(b, 'binh')]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const states = [(await read(a.id)).status, (await read(b.id, 'binh')).status].sort();
      expect(states).toEqual(['DEPOSIT_OFFERED', 'DEPOSIT_PENDING']);
    });

    it('skipping the deposit still allows one later (REQ-016)', async () => {
      const request = await offered();
      const skipped = (await api.as('an').post(`${CUSTOMER}/${request.id}/no-deposit`, { version: request.version })).body.data;
      expect([skipped.status, skipped.depositChoice]).toEqual(['VISIT_READY', 'NO_DEPOSIT']);
      expect((await startDeposit(skipped)).body.data.status).toBe('DEPOSIT_PENDING');
    });

    it('unpaid past its time returns to the choice; the customer can also give it up', async () => {
      const pending = (await startDeposit(await offered())).body.data;
      await Deposit.collection.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const back = await read(pending.id);
      expect([back.status, back.depositState, back.deposit]).toEqual(['DEPOSIT_OFFERED', null, null]);
      const second = (await startDeposit(back)).body.data;
      await cancelDeposit({ user: user('an'), depositId: second.deposit.id });
      expect((await read(pending.id)).status).toBe('DEPOSIT_OFFERED');
      expect((await Car.findById(carId).lean()).status).toBe('AVAILABLE');
    });

    it('paid through staff or VNPay keeps the car to the end of the visit day (REQ-021)', async () => {
      const byStaff = await paid();
      expect(byStaff).toMatchObject({ status: 'VISIT_READY', depositState: 'PAID', receipt: { reference: 'FT-1', amountVnd: 7000000 } });
      const endOfDay = new Date(new Date(visitTime(3, 0)).getTime() - 1).getTime();
      expect(new Date(byStaff.deposit.expiresAt).getTime()).toBe(endOfDay);

      carId = await api.addCar();
      const pending = (await startDeposit(await offered('binh'), 'binh', { paymentProvider: 'VNPAY' })).body.data;
      const links = [];
      for (let i = 0; i < 2; i += 1) links.push(await createVnpayPaymentIntent({ user: user('binh'), depositId: pending.deposit.id, ipAddress: '1.1.1.1' }));
      const query = {
        vnp_TxnRef: links[0].vnpTxnRef, vnp_TransactionNo: '100', vnp_Amount: '700000000', vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_PayDate: '20261231103045',
      };
      expect((await handleVnpayIpn({ query: { ...query, vnp_SecureHash: signParams(query, SECRET) } })).outcome).toBe('APPLIED');
      const online = await read(pending.id, 'binh');
      expect([online.status, new Date(online.deposit.expiresAt).getTime()]).toEqual(['VISIT_READY', endOfDay]);
    });

    it('paid and expired waits for a Manager, then shows the refund (REQ-024)', async () => {
      const request = await paid();
      await expireDeposit(request.deposit.id, new Date(Date.now() + 5 * 24 * 3600000));
      expect(await read(request.id)).toMatchObject({ depositState: 'REFUND_PENDING' });
      expect(await Deposit.findOne({}).lean()).toMatchObject({ reviewRequired: true, paymentStatus: 'REFUND_PENDING' });
      await refundDeposit({ user: user('manager'), depositId: request.deposit.id, refundAmount: 7000000, refundReference: 'R1' });
      expect(await read(request.id)).toMatchObject({ depositState: 'REFUNDED' });
      const { body } = await api.as('manager').get(`${STAFF}/${request.id}`);
      expect(body.data.history.find(({ action }) => action === 'DEPOSIT_PAID')).toMatchObject({ actorRole: 'MANAGER' });
    });
  });

  describe('other customers, cancelling and the calendar (AC-05, AC-06, AC-08)', () => {
    it('a paid deposit ends the requests of others and keeps the visit of the buyer', async () => {
      const other = await offered('binh', { scheduledAt: visitTime(3) });
      await startDeposit(await offered());
      expect((await read(other.id, 'binh')).status).toBe('DEPOSIT_OFFERED');
      const deposit = await Deposit.findOne({}).lean();
      await confirmDepositPayment({ user: user('manager'), depositId: String(deposit._id), paymentReference: 'FT-1' });
      expect((await read(other.id, 'binh')).status).toBe('CANCELLED');
      await reconcileOpenAppointments({});
      const rows = await Appointment.find({}).lean();
      expect(rows.find(row => String(row.customer) === String(api.people.an.customer)).status).toBe('CONFIRMED');
      expect(rows.find(row => String(row.customer) === String(api.people.binh.customer)).status).toBe('CANCELLED');
      await api.settleMail();
      expect(api.mails.filter(({ to }) => to === 'binh@example.com')).toHaveLength(2);
    });

    it('a car held by a deposit cannot be sold from the sales screen (REQ-029)', async () => {
      await paid();
      await expect(updateCarStatus({ carId, targetStatus: 'SOLD', userId: String(api.people.manager._id) })).rejects.toMatchObject({ code: 'CAR_HELD_BY_DEPOSIT' });
      expect((await Car.findById(carId).lean()).status).toBe('RESERVED');
    });

    it('a car that is free can still change its state', async () => {
      await updateCarStatus({ carId, targetStatus: 'RESERVED', userId: String(api.people.manager._id) });
      expect((await Car.findById(carId).lean()).status).toBe('RESERVED');
    });

    it('cancelling closes the visit and the unpaid deposit and frees the car', async () => {
      const pending = (await startDeposit(await offered())).body.data;
      const { body } = await api.as('an').post(`${CUSTOMER}/${pending.id}/cancel`, { version: pending.version, reason: 'Bận' });
      expect(body.data.status).toBe('CANCELLED');
      expect((await Appointment.findOne({}).lean()).status).toBe('CANCELLED');
      expect((await Deposit.findOne({}).lean()).status).toBe('CANCELLED');
      expect((await Car.findById(carId).lean()).status).toBe('AVAILABLE');
    });

    it('is refused with a paid deposit, and for a stale page', async () => {
      const request = await paid();
      const cancel = version => api.as('an').post(`${CUSTOMER}/${request.id}/cancel`, { version });
      expect((await cancel(request.version)).body.code).toBe('PURCHASE_DEPOSIT_PAID');
      expect((await cancel(1)).body.code).toBe('PURCHASE_STATE_CONFLICT');
    });

    it('two people at the same moment: one is told the request changed', async () => {
      const { id, version } = (await submit()).body.data;
      const answers = await Promise.all([
        api.as('manager').post(`${STAFF}/${id}/confirm`, { version }), api.as('an').post(`${CUSTOMER}/${id}/cancel`, { version }),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const request = await read(id);
      const visit = await Appointment.findOne({}).lean();
      expect([['DEPOSIT_OFFERED', 'CONFIRMED'], ['CANCELLED', 'CANCELLED']]).toContainEqual([request.status, visit.status]);
    });

    it('moving a paid visit moves the hold with it (REQ-028)', async () => {
      const request = await paid();
      await rescheduleVisitAsStaff({
        id: request.visit.appointmentId, userId: String(api.people.manager._id), scheduledAt: new Date(visitTime(4)),
      });
      const moved = await read(request.id);
      expect(moved.visit.appointmentId).not.toBe(request.visit.appointmentId);
      expect(new Date(moved.visit.scheduledAt).toISOString()).toBe(visitTime(4));
      expect(new Date(moved.deposit.expiresAt).getTime()).toBe(new Date(visitTime(5, 0)).getTime() - 1);
    });

    it('a deposit and a manual change of the car at the same moment: only one wins', async () => {
      const request = await offered();
      const [deposit, change] = await Promise.allSettled([
        startDeposit(request), updateCarStatus({ carId, targetStatus: 'DELISTED', userId: String(api.people.manager._id) }),
      ]);
      const status = (await Car.findById(carId).lean()).status;
      expect([deposit.value.status === 200, change.status === 'fulfilled', status]).toEqual(
        status === 'RESERVED' ? [true, false, 'RESERVED'] : [false, true, 'DELISTED'],
      );
    });

    it('cancelling from the calendar ends the request, except with a paid deposit (REQ-028)', async () => {
      const cancelVisit = request => cancelMyVisit({
        customerId: String(api.people.an.customer), userId: String(api.people.an._id), id: request.visit.appointmentId, reason: 'Bận',
      });
      const first = (await submit()).body.data;
      await cancelVisit(first);
      expect((await read(first.id)).status).toBe('CANCELLED');
      const request = await paid();
      // Customers may only cancel visits staff have not confirmed yet.
      await Appointment.collection.updateMany({ status: 'CONFIRMED' }, { $set: { status: 'PENDING' } });
      await expect(cancelVisit(request)).rejects.toMatchObject({ code: 'PURCHASE_DEPOSIT_PAID' });
      expect((await read(request.id)).status).toBe('VISIT_READY');
    });

    it('a signed slip is stored for the policy in force and can be read back (REQ-036)', async () => {
      const files = new Map();
      const media = {
        put: async (id, bytes) => { files.set(id, bytes); return { publicId: `p/${id}`, format: 'png' }; },
        read: async ({ id }) => ({ bytes: files.get(id), contentType: 'image/png' }), remove: async () => files.clear(),
      };
      const staff = createStaffPurchaseActions({
        ...await getPurchaseParts(), media, people: { customer: async () => null, accountOf: async () => user('an') }, reassignVisit: null, notify: () => {},
      });
      const manager = { id: String(api.people.manager._id), name: 'manager', role: 'MANAGER', roles: ['MANAGER'] };
      const { id, version, policy } = await offered();
      const bytes = Buffer.from('slip');
      await expect(staff.addPolicySlip(manager, id, { version, policyVersion: 'a'.repeat(64), bytes })).rejects.toMatchObject({ code: 'DEPOSIT_POLICY_CHANGED' });
      const saved = await staff.addPolicySlip(manager, id, { version, policyVersion: policy.version, bytes });
      expect(saved.policySlips).toHaveLength(1);
      expect((await staff.readPolicySlip(manager, id, saved.policySlips[0].id)).bytes).toEqual(bytes);
      const deposited = await staff.startDeposit(manager, id, { version: saved.version, policyVersion: policy.version, amountVnd: 7000000, paymentProvider: 'MANUAL' });
      expect(deposited.status).toBe('DEPOSIT_PENDING');
    });
  });
});
