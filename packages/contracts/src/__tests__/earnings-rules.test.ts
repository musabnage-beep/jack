import { describe, expect, it } from 'vitest';

import {
  COD_COLLECTION_STATUSES,
  DEFAULT_DRIVER_COMPENSATION,
  EARNINGS_PERIODS,
  collectionVariance,
  computeDeliveryEarning,
  earningsRanges,
  evaluateSettlement,
  isOutstandingCollection,
} from '../earnings-rules.js';
import { ERROR_CODES } from '../errors.js';

describe('what a delivery earns', () => {
  it('pays the flat amount plus the configured share of the fee', () => {
    expect(
      computeDeliveryEarning({
        deliveryFee: 1500,
        compensation: { perDeliveryFee: 500, deliveryFeeShareBasisPoints: 5000 },
      }),
    ).toBe(1250);
  });

  it('holds no amount of its own, so the dials are the only source', () => {
    // The brief's rule, as a test: no 50 SAR, no 100 SAR, nothing in between.
    // Zero both dials and the function pays zero - which is wrong as a policy
    // and right as behaviour, because it proves the figure came from config.
    expect(
      computeDeliveryEarning({
        deliveryFee: 9999,
        compensation: { perDeliveryFee: 0, deliveryFeeShareBasisPoints: 0 },
      }),
    ).toBe(0);
  });

  it('still pays the driver who rode out on a free delivery', () => {
    // A promotion that waives the fee is the store's decision about the
    // customer. The driver made the same journey and a share of nothing is
    // nothing, so the flat component is the only thing standing between them
    // and an unpaid trip.
    expect(
      computeDeliveryEarning({
        deliveryFee: 0,
        compensation: { perDeliveryFee: 700, deliveryFeeShareBasisPoints: 10_000 },
      }),
    ).toBe(700);
  });

  it('hands over the whole fee when nothing has been configured', () => {
    // The fallback is not a figure anybody typed: it is the delivery fee the
    // branch already charges. A half-seeded database therefore pays something
    // defensible rather than paying zero until payroll notices.
    expect(
      computeDeliveryEarning({
        deliveryFee: 1500,
        compensation: DEFAULT_DRIVER_COMPENSATION,
      }),
    ).toBe(1500);
  });

  it('stays an integer number of halalas on a share that does not divide', () => {
    // 3333 basis points of 1000 is 333.3. A float here would reach the database
    // as a fractional halala and be truncated differently by every reader.
    const earning = computeDeliveryEarning({
      deliveryFee: 1000,
      compensation: { perDeliveryFee: 0, deliveryFeeShareBasisPoints: 3333 },
    });

    expect(earning).toBe(333);
    expect(Number.isInteger(earning)).toBe(true);
  });

  it('refuses a fee that is not money', () => {
    expect(() =>
      computeDeliveryEarning({
        deliveryFee: 15.5,
        compensation: DEFAULT_DRIVER_COMPENSATION,
      }),
    ).toThrow();
    expect(() =>
      computeDeliveryEarning({
        deliveryFee: -100,
        compensation: DEFAULT_DRIVER_COMPENSATION,
      }),
    ).toThrow();
  });
});

describe('the life of one order of cash', () => {
  it('counts only uncounted cash as outstanding', () => {
    expect(isOutstandingCollection('collected')).toBe(true);
    expect(isOutstandingCollection('settled')).toBe(false);
    // A written-off order's cash is not owed as takings. Chasing it would send
    // a branch after money that was refunded.
    expect(isOutstandingCollection('voided')).toBe(false);
  });

  it('has no state meaning "we expect cash eventually"', () => {
    // A row is written at the handover and at no other time, so a row that
    // exists is cash that changed hands. A `pending` state would be a statement
    // about an order, which the order table already makes.
    expect(COD_COLLECTION_STATUSES).toEqual(['collected', 'settled', 'voided']);
  });

  it('reports a short count as a negative number rather than refusing it', () => {
    // The driver took what they took. A server that rejected the figure would
    // leave the truth unrecorded while the shortfall stayed in a pocket.
    expect(collectionVariance({ expectedAmount: 5000, collectedAmount: 4500 })).toBe(-500);
    expect(collectionVariance({ expectedAmount: 5000, collectedAmount: 5500 })).toBe(500);
    expect(collectionVariance({ expectedAmount: 5000, collectedAmount: 5000 })).toBe(0);
  });
});

describe('closing out a driver', () => {
  it('sums the rows it was handed and counts them', () => {
    const verdict = evaluateSettlement({
      outstanding: [
        { id: 'a', collectedAmount: 4500 },
        { id: 'b', collectedAmount: 10_000 },
        { id: 'c', collectedAmount: 325 },
      ],
    });

    expect(verdict).toEqual({ allowed: true, totalAmount: 14_825, collectionCount: 3 });
  });

  it('refuses the second settlement instead of filing an empty one', () => {
    // This is the duplicate-settlement path, and it arrives from the only
    // direction it ever arrives from: the first request settled the cash, so
    // the double tap behind it finds nothing outstanding. A cheerful zero-value
    // settlement would leave two records of one count.
    const verdict = evaluateSettlement({ outstanding: [] });

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) throw new Error('unreachable');
    expect(verdict.code).toBe(ERROR_CODES.NOTHING_TO_SETTLE);
    expect(verdict.message).toContain('already exists');
  });

  it('refuses an amount that is not money rather than storing it', () => {
    expect(() =>
      evaluateSettlement({ outstanding: [{ id: 'a', collectedAmount: 10.5 }] }),
    ).toThrow();
  });
});

describe('the driver\u2019s today, week and month', () => {
  /** 2026-03-10 is a Tuesday. 21:00 UTC is midnight Riyadh, so this is the 11th. */
  const lateTuesdayUtc = new Date('2026-03-10T21:30:00.000Z');

  it('rolls the day over at Riyadh midnight, not the container\u2019s', () => {
    // A UTC server would call this 21:30 on the 10th and put a delivery made
    // now into yesterday's earnings, which a driver checking their own evening
    // would read as money that went missing.
    const ranges = earningsRanges(lateTuesdayUtc);

    expect(ranges.today.from.toISOString()).toBe('2026-03-10T21:00:00.000Z');
    expect(ranges.today.to.toISOString()).toBe('2026-03-11T21:00:00.000Z');
  });

  it('starts the week on Saturday, because that is the working week here', () => {
    // Friday and Saturday are the weekend in Saudi Arabia. A Monday start would
    // cut a driver's own week in half and put the halves in different totals.
    const ranges = earningsRanges(new Date('2026-03-10T12:00:00.000Z'));

    // 2026-03-07 is the Saturday before Tuesday the 10th.
    expect(ranges.week.from.toISOString()).toBe('2026-03-06T21:00:00.000Z');
    expect(ranges.week.to.toISOString()).toBe('2026-03-13T21:00:00.000Z');
  });

  it('treats a Saturday as day one of its own week, not the last of the previous', () => {
    const ranges = earningsRanges(new Date('2026-03-07T09:00:00.000Z'));

    expect(ranges.week.from.toISOString()).toBe('2026-03-06T21:00:00.000Z');
    expect(ranges.today.from.toISOString()).toBe('2026-03-06T21:00:00.000Z');
  });

  it('spans the Riyadh month, including the one that crosses a year', () => {
    const ranges = earningsRanges(new Date('2026-12-20T09:00:00.000Z'));

    expect(ranges.month.from.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(ranges.month.to.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });

  it('closes every range half-open, so the three totals cannot double count', () => {
    // Midnight is a real instant that real orders land on. If `to` were
    // inclusive, the delivery that landed exactly there would be counted in
    // both the day that ended and the day that began.
    for (const period of EARNINGS_PERIODS) {
      const ranges = earningsRanges(lateTuesdayUtc);
      expect(ranges[period].from.getTime()).toBeLessThan(ranges[period].to.getTime());
    }

    const ranges = earningsRanges(lateTuesdayUtc);
    const nextDay = earningsRanges(new Date(ranges.today.to.getTime() + 1));

    expect(nextDay.today.from.getTime()).toBe(ranges.today.to.getTime());
  });

  it('puts today inside this week and this week\u2019s start inside this month', () => {
    const ranges = earningsRanges(new Date('2026-03-10T12:00:00.000Z'));

    expect(ranges.today.from.getTime()).toBeGreaterThanOrEqual(ranges.week.from.getTime());
    expect(ranges.today.to.getTime()).toBeLessThanOrEqual(ranges.week.to.getTime());
    expect(ranges.today.from.getTime()).toBeGreaterThanOrEqual(ranges.month.from.getTime());
  });
});
