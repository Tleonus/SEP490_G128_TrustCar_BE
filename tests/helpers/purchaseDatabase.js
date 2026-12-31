/**
 * @file purchaseDatabase.js
 * @description The real purchase APIs over a throw-away database of a LOCAL MongoDB replica set.
 * Suites using it are skipped unless PURCHASE_TEST_MONGODB_URI points at this very machine:
 *
 *   PURCHASE_TEST_MONGODB_URI="mongodb://127.0.0.1:27017/?replicaSet=rs0" npx jest tests/purchase-integration
 *
 * It never reads MONGODB_URI, so the shared database cannot be reached from here.
 */

import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { runSetup } from '../../scripts/setup-purchase-requests.js';
import { createCustomerPurchaseRouter } from '../../src/app/customer_purchase_requests/router.js';
import { getRuntimeApplication as customerApplication } from '../../src/app/customer_purchase_requests/service.js';
import { createStaffPurchaseRouter } from '../../src/app/staff_purchase_requests/router.js';
import { getRuntimeApplication as staffApplication } from '../../src/app/staff_purchase_requests/service.js';
import Appointment from '../../src/app/appointments/model.js';
import Car from '../../src/app/cars/model.js';
import Deposit from '../../src/app/deposits/model.js';
import User from '../../src/app/users/model.js';
import Customer from '../../src/models/Customer.js';
import { setPurchaseMailPorts, settlePurchaseMail } from '../../src/helpers/purchase_requests/purchaseMail.js';
import { errorHandler } from '../../src/middlewares/errorMiddleware.js';
import { AppError } from '../../src/utils/apiResponse.js';

const uri = process.env.PURCHASE_TEST_MONGODB_URI ?? '';
export const hasLocalDatabase = /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(uri);

export const CUSTOMER = '/api/v1/customer/purchase-requests';
export const STAFF = '/api/v1/staff/purchase-requests';
const HOUR = 3600000;
const VN = 7 * HOUR;
const { ObjectId } = mongoose.Types;

/** `days` from today at an hour of Vietnam. */
export const visitTime = (days, hour = 10) => {
  const today = Math.floor((Date.now() + VN) / (24 * HOUR)) * 24 * HOUR - VN;
  return new Date(today + days * 24 * HOUR + hour * HOUR).toISOString();
};

export async function openPurchaseDatabase() {
  const mails = [];
  const people = {};
  await mongoose.connect(uri, { dbName: `purchase_test_${process.pid}_${Date.now()}`, autoIndex: false });
  const { db } = mongoose.connection;
  setPurchaseMailPorts({ send: async mail => { mails.push(mail); } });

  async function person(key, roleName, customerName = null) {
    const customer = customerName && new ObjectId();
    if (customer) await Customer.collection.insertOne({ _id: customer, fullName: customerName, email: `${key}@example.com`, phone: '0900000001', isActive: true });
    const _id = new ObjectId();
    const row = { _id, fullName: customerName ?? key, email: `${key}@example.com`, roleName, roleNames: [roleName], isActive: true, ...(customer ? { customer } : {}) };
    await User.collection.insertOne(row);
    people[key] = row;
  }

  const auth = (req, _res, next) => {
    const user = people[req.get('x-test-user')];
    if (!user) return next(new AppError('Sign in.', 401, 'MSG01'));
    Object.assign(req, { userId: String(user._id), userRoleNames: user.roleNames, user });
    return next();
  };
  const app = express();
  app.use(express.json());
  app.use(CUSTOMER, createCustomerPurchaseRouter({ auth, getApplication: customerApplication }));
  app.use(STAFF, createStaffPurchaseRouter({ auth, getApplication: staffApplication }));
  app.use(errorHandler);

  const as = user => Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, body) => {
    const call = request(app)[method](path).set('x-test-user', user);
    return body === undefined ? call : call.send(body);
  }]));
  let cars = 0;

  return {
    db, people, mails, as, settleMail: settlePurchaseMail,
    async setUp() {
      await runSetup({ argv: ['--apply', `--confirm-db=${db.databaseName}`], db, log: () => {} });
      await Promise.all([Appointment, Deposit, Car].map(model => model.createIndexes()));
      await person('an', 'CUSTOMER', 'Khách An');
      await person('binh', 'CUSTOMER', 'Khách Bình');
      await person('sales', 'SALES_STAFF');
      await person('sales2', 'SALES_STAFF');
      await person('sales3', 'SALES_STAFF');
      await person('manager', 'MANAGER');
    },
    async reset() {
      await settlePurchaseMail();
      mails.length = 0;
      await Promise.all(['purchase_requests', 'deposits', 'appointments', 'cars', 'vnpay_ipn_logs'].map(name => db.collection(name).deleteMany({})));
    },
    async addCar(extra = {}) {
      cars += 1;
      const _id = new ObjectId();
      await Car.collection.insertOne({
        _id, vehicleCode: `TC-2026-${String(cars).padStart(4, '0')}`, vin: `JM${String(cars).padStart(15, '0')}`, licensePlate: `30A-${10000 + cars}`,
        make: 'Mazda', model: 'CX-5', year: 2022, mileage: 1000, price: 700000000, status: 'AVAILABLE', isActive: true, images: [], priceHistory: [],
        statusChangedAt: new Date(), createdBy: people.manager._id, createdAt: new Date(), updatedAt: new Date(), ...extra,
      });
      return String(_id);
    },
    submission: (carId, extra = {}) => ({
      requestRef: `ref-${new ObjectId()}`, carId, contactPhone: '0900 000 001', paymentPlan: 'FULL', desiredPriceVnd: 680000000, note: 'Xem buổi sáng', scheduledAt: visitTime(2), ...extra,
    }),
    async close() {
      await settlePurchaseMail();
      setPurchaseMailPorts(null);
      await db.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
