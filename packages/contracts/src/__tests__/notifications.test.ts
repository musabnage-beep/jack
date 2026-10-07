import { describe, expect, it } from 'vitest';

import {
  assignmentDedupeKey,
  assignmentNotification,
  type AssignmentNotificationInput,
} from '../notifications.js';

const ORDER = '55555555-5555-5555-5555-555555555555';
const DRIVER = '66666666-6666-6666-6666-666666666666';
const OTHER_DRIVER = '77777777-7777-7777-7777-777777777777';

function input(overrides: Partial<AssignmentNotificationInput> = {}): AssignmentNotificationInput {
  return {
    orderId: ORDER,
    orderNumber: 'JK-2026-0042',
    courierId: DRIVER,
    branchName: 'فرع الملز',
    customerArea: 'حي النخيل',
    total: 18750,
    paymentMethod: 'cod',
    ...overrides,
  };
}

describe('the assignment push', () => {
  it('puts every fact the driver needs in the body, not only in data', () => {
    // `data` is unreadable until the app is open, and the whole point of this
    // message is to be useful on a lock screen.
    const { bodyAr } = assignmentNotification(input());

    expect(bodyAr).toContain('JK-2026-0042');
    expect(bodyAr).toContain('فرع الملز');
    expect(bodyAr).toContain('حي النخيل');
    expect(bodyAr).toContain('187.50');
    expect(bodyAr).toContain('دفع عند الاستلام');
  });

  it('renders halalas as riyals with ASCII digits', () => {
    // The notification sits directly above the app's own order card, and two
    // renderings of the same figure an inch apart reads as a bug.
    expect(assignmentNotification(input({ total: 5 })).bodyAr).toContain('0.05 ر.س');
    expect(assignmentNotification(input({ total: 100_000 })).bodyAr).toContain('1000.00 ر.س');
  });

  it('says whether the driver is being paid at the door', () => {
    expect(assignmentNotification(input({ paymentMethod: 'cod' })).bodyAr).toContain(
      'دفع عند الاستلام',
    );
    expect(assignmentNotification(input({ paymentMethod: 'card' })).bodyAr).toContain('مدفوع');
  });

  it('never carries a street or building number', () => {
    // A lock screen renders to whoever is holding the phone. The full address
    // is given inside the app, after accepting.
    const payload = assignmentNotification(input({ customerArea: 'حي النخيل' }));
    const serialised = JSON.stringify(payload);

    expect(serialised).not.toContain('شارع');
    expect(Object.keys(payload.data)).toEqual([
      'type',
      'orderId',
      'orderNumber',
      'branchName',
      'customerArea',
      'total',
      'paymentMethod',
      'screen',
    ]);
  });

  it('keeps data flat and entirely strings, which is all FCM carries', () => {
    // A nested value silently becomes '[object Object]' on the handset.
    const { data } = assignmentNotification(input());

    for (const value of Object.values(data)) {
      expect(typeof value).toBe('string');
    }
  });

  it('sends the app to the order rather than to a URL it was handed', () => {
    // The deep link is assembled from these keys, so a malformed one cannot
    // navigate the app somewhere unintended.
    const { data } = assignmentNotification(input());

    expect(data.screen).toBe('order');
    expect(data.orderId).toBe(ORDER);
  });
});

describe('a reassignment', () => {
  it('tells the receiving driver the order was moved to them', () => {
    const payload = assignmentNotification(input({ isReassignment: true }));

    expect(payload.type).toBe('order_reassigned');
    expect(payload.titleAr).toBe('تم تحويل طلب إليك');
    expect(payload.data.type).toBe('order_reassigned');
  });

  it('reads as a new order when it is one', () => {
    const payload = assignmentNotification(input());

    expect(payload.type).toBe('order_assigned');
    expect(payload.titleAr).toBe('طلب جديد');
  });
});

describe('the dedupe key', () => {
  it('is identical for the same order and driver, so a retry sends nothing', () => {
    // The unique index enforces it; this only has to be stable for one event.
    expect(assignmentNotification(input()).dedupeKey).toBe(
      assignmentNotification(input()).dedupeKey,
    );
  });

  it('is unchanged by a reassignment back to the same driver', () => {
    // A dispatcher who moves an order away and changes their mind gets no
    // second buzz. The driver still has the order in their list either way.
    expect(assignmentNotification(input({ isReassignment: true })).dedupeKey).toBe(
      assignmentNotification(input()).dedupeKey,
    );
  });

  it('differs when the order goes to somebody else', () => {
    expect(assignmentNotification(input({ courierId: OTHER_DRIVER })).dedupeKey).not.toBe(
      assignmentNotification(input()).dedupeKey,
    );
  });

  it('differs between two orders held by one driver', () => {
    expect(assignmentDedupeKey('order-a', DRIVER)).not.toBe(assignmentDedupeKey('order-b', DRIVER));
  });

  it('names both the order and the driver', () => {
    expect(assignmentDedupeKey(ORDER, DRIVER)).toBe(`order_assigned:${ORDER}:${DRIVER}`);
  });
});
