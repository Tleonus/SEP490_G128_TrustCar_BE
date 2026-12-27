/**
 * @file deposit-expiry-paid.test.js
 * @description KAN-22 — kịch bản "đã thanh toán cọc nhưng quá hạn 24h để
 * thanh toán phần còn lại". Khi `expireDeposit` chạy với một hold đang ở
 * `DEPOSIT_PAID / DEPOSIT_PAID`, hệ thống phải:
 *   - chuyển deposit sang EXPIRED
 *   - chuyển paymentStatus → REFUND_PENDING (nhân viên sẽ xử lý hoàn cọc)
 *   - tháo holdActive và trả xe RESERVED → AVAILABLE
 *   - ghi history + ActivityLog với action DEPOSIT_EXPIRED
 */

import { jest } from '@jest/globals';
import {
  DepositStatus,
  DepositPaymentStatus,
  DepositAction,
} from '../src/constants/depositConstants.js';

// ── In-memory stand-ins for the deposit repository ───────────────────────────
//
// `deposits/service.js` chỉ nói chuyện với MongoDB qua `repositories/depositRepository.js`,
// nên chỉ cần thay nguyên module đó là cả `expireDeposit` chạy được mà không cần DB.
// `utils/depositTransaction.js` cũng được thay thế để bỏ qua MongoDB transaction
// (gọi thẳng work(null), giống chế độ standalone thật).

const depositStore = new Map();
const carStore = new Map();
const auditLog = [];

const matches = (row, filter = {}) =>
  Object.entries(filter).every(([key, cond]) => {
    const val = row[key];
    if (cond && typeof cond === 'object') {
      if (cond.$in) return cond.$in.some((c) => String(c) === String(val));
      if (cond.$lte) return new Date(val).getTime() <= new Date(cond.$lte).getTime();
      if (cond.$gt) return new Date(val).getTime() > new Date(cond.$gt).getTime();
    }
    return String(val) === String(cond);
  });

const fakeRepo = {
  findDepositById: jest.fn(async (id) =>
    depositStore.has(String(id)) ? structuredClone(depositStore.get(String(id))) : null),

  transitionDeposit: jest.fn(async ({ id, fromStatuses, extraFilter = {}, set, historyEntry }) => {
    const row = depositStore.get(String(id));
    if (!row) return null;
    if (!fromStatuses.includes(row.status)) return null;
    if (!matches(row, extraFilter)) return null;
    const next = { ...row, ...set };
    next.history = [...(row.history || []), historyEntry];
    depositStore.set(String(id), next);
    return structuredClone(next);
  }),

  releaseCarIfHeldBy: jest.fn(async ({ carId }) => {
    const car = carStore.get(String(carId));
    if (!car || car.status !== 'RESERVED') return null;
    car.status = 'AVAILABLE';
    car.statusChangedAt = new Date();
    return { status: 'AVAILABLE' };
  }),

  markCarReleased: jest.fn(async (id, released) => {
    const row = depositStore.get(String(id));
    if (row) row.carReleasedOnClose = released;
  }),

  writeAudit: jest.fn(async (entry) => { auditLog.push(entry); return [entry]; }),
  writeAuditSafe: jest.fn(async () => { }),
};

jest.unstable_mockModule('../src/repositories/depositRepository.js', () => ({
  default: fakeRepo,
  ...fakeRepo,
}));

jest.unstable_mockModule('../src/utils/depositTransaction.js', () => ({
  runDepositAtomic: (work) => work(null),
  supportsTransactions: async () => false,
}));

// Deposit model (dùng cho nhánh listDeposits, không gọi ở test này nhưng
// vẫn import trong service — để một stub rỗng cho yên tâm).
jest.unstable_mockModule('../src/app/deposits/model.js', () => ({
  default: { find: () => ({ lean: async () => [] }), countDocuments: async () => 0 },
}));

const { expireDeposit } = await import('../src/app/deposits/service.js');

// ── Fixtures ────────────────────────────────────────────────────────────────

const seedPaidHold = (overrides = {}) => {
  const id = 'dep-paid-1';
  const carId = 'car-paid-1';
  const now = new Date();
  // 24h đã trôi qua kể từ reservedAt
  const reservedAt = new Date(now.getTime() - 25 * 60 * 60 * 1000);
  const expiresAt = new Date(reservedAt.getTime() + 24 * 60 * 60 * 1000);

  depositStore.set(id, {
    _id: id,
    depositCode: 'DC-TEST-PAID',
    carId,
    carVehicleCode: 'TC-TEST-0001',
    userId: 'user-1',
    status: DepositStatus.DEPOSIT_PAID,
    paymentStatus: DepositPaymentStatus.DEPOSIT_PAID,
    holdActive: true,
    depositAmount: 10_000_000,
    reservedAt,
    expiresAt,
    carStatusChangedAt: reservedAt,
    history: [],
    ...overrides,
  });

  carStore.set(carId, { _id: carId, status: 'RESERVED', statusChangedAt: reservedAt });
  return { id, carId };
};

beforeEach(() => {
  depositStore.clear();
  carStore.clear();
  auditLog.length = 0;
  jest.clearAllMocks();
});

// ── Test ────────────────────────────────────────────────────────────────────

describe('expireDeposit — deposit đã thanh toán nhưng quá hạn 24h', () => {
  it('chuyển deposit sang EXPIRED/REFUND_PENDING và trả xe về AVAILABLE', async () => {
    const { id, carId } = seedPaidHold();

    const result = await expireDeposit(id);

    expect(result).not.toBeNull();
    expect(result.status).toBe(DepositStatus.EXPIRED);
    expect(result.paymentStatus).toBe(DepositPaymentStatus.REFUND_PENDING);
    expect(result.holdActive).toBe(false);
    expect(result.expiredAt).toBeInstanceOf(Date);
    expect(result.cancelReason).toMatch(/hết thời gian giữ xe/i);

    // Xe trả về AVAILABLE
    expect(carStore.get(carId).status).toBe('AVAILABLE');
    expect(fakeRepo.releaseCarIfHeldBy).toHaveBeenCalledTimes(1);

    // History ghi đúng action
    const lastHistory = result.history.at(-1);
    expect(lastHistory.action).toBe(DepositAction.EXPIRED);

    // Audit log có bản ghi hết hạn
    expect(auditLog).toHaveLength(1);
    expect(auditLog[0].metadata.action).toBe(DepositAction.EXPIRED);
  });

  it('không làm gì nếu deposit đã COMPLETED (khách đã mua xe)', async () => {
    const { id, carId } = seedPaidHold({
      status: DepositStatus.COMPLETED,
      paymentStatus: DepositPaymentStatus.FULLY_PAID,
      holdActive: false,
    });
    // xe đã SOLD, không phải RESERVED
    carStore.set(carId, { _id: carId, status: 'SOLD', statusChangedAt: new Date() });

    const result = await expireDeposit(id);

    expect(result).toBeNull(); // không xử lý
    expect(depositStore.get(id).status).toBe(DepositStatus.COMPLETED);
    expect(carStore.get(carId).status).toBe('SOLD'); // xe vẫn SOLD
    expect(fakeRepo.releaseCarIfHeldBy).not.toHaveBeenCalled();
  });
});
