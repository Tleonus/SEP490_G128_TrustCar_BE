/**
 * Car status state machine (GBR-05, BF-01): a car goes on sale only after it passed the CPO inspection.
 */
import { CAR_STATUS_TRANSITIONS, CarStatus } from '../src/constants/appConstants.js';

const into = (target) => Object.entries(CAR_STATUS_TRANSITIONS)
  .filter(([, next]) => next.includes(target))
  .map(([from]) => from)
  .sort();

describe('CAR_STATUS_TRANSITIONS', () => {
  it('reaches AVAILABLE only from APPROVED_CPO or from RESERVED (deposit ended)', () => {
    expect(into(CarStatus.AVAILABLE)).toEqual([CarStatus.APPROVED_CPO, CarStatus.RESERVED].sort());
  });

  it('sends a new or reconditioned car to the inspection, not to the floor', () => {
    expect(CAR_STATUS_TRANSITIONS[CarStatus.INCOMING]).toEqual(
      expect.arrayContaining([CarStatus.UNDER_INSPECTION, CarStatus.MAINTENANCE, CarStatus.DELISTED]),
    );
    expect(CAR_STATUS_TRANSITIONS[CarStatus.INCOMING]).not.toContain(CarStatus.AVAILABLE);
    expect(CAR_STATUS_TRANSITIONS[CarStatus.MAINTENANCE]).toEqual([CarStatus.INCOMING, CarStatus.DELISTED]);
  });

  it('keeps SOLD and DELISTED terminal', () => {
    expect(CAR_STATUS_TRANSITIONS[CarStatus.SOLD]).toEqual([]);
    expect(CAR_STATUS_TRANSITIONS[CarStatus.DELISTED]).toEqual([]);
  });
});
