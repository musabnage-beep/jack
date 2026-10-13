import { describe, expect, it } from 'vitest';

import { DELIVERY_ISSUE_TYPE_LABELS_AR } from '../delivery-issues.js';
import {
  assignmentDedupeKey,
  assignmentNotification,
  cashSettledNotification,
  deliveryIssueUpdateNotification,
  orderCancelledNotification,
  orderUnassignedNotification,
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

describe('losing an order to another driver', () => {
  const MOMENT = new Date('2026-10-10T09:15:00.000Z');

  function unassigned(reason: string | null = 'العميل قريب من مندوب آخر') {
    return orderUnassignedNotification({
      orderId: ORDER,
      orderNumber: 'JK-2026-0042',
      courierId: DRIVER,
      reason,
      reassignedAt: MOMENT,
    });
  }

  it('tells the driver to stop, in the body', () => {
    // The one message here whose absence is dangerous rather than unhelpful:
    // a driver who was not told keeps riding to an address that is no longer
    // theirs, while the order travels there with somebody else.
    expect(unassigned().bodyAr).toContain('لا تتابع التوصيل');
    expect(unassigned().titleAr).toBe('تم تحويل الطلب إلى مندوب آخر');
  });

  it('carries the dispatcher’s reason through verbatim', () => {
    expect(unassigned().bodyAr).toContain('العميل قريب من مندوب آخر');
  });

  it('says so plainly when no reason was given', () => {
    expect(unassigned(null).bodyAr).toContain('لم تُذكر الأسباب');
  });

  it('sends the tap to the list and not to the order', () => {
    // `GET /driver/orders/:id` answers 404 once the order is somebody else's,
    // so a tap aimed at the order would turn the clearest message in the file
    // into an error page. The id is still carried so the app can drop the card.
    const { data } = unassigned();

    expect(data.screen).toBe('orders');
    expect(data.orderId).toBe(ORDER);
  });

  it('buzzes again when the same order is taken away a second time', () => {
    // A shift where an order moves A → B → A → B must tell A both times. This
    // is the one dedupe key in the file that is deliberately timestamped.
    const later = orderUnassignedNotification({
      orderId: ORDER,
      orderNumber: 'JK-2026-0042',
      courierId: DRIVER,
      reason: null,
      reassignedAt: new Date('2026-10-10T10:30:00.000Z'),
    });

    expect(later.dedupeKey).not.toBe(unassigned(null).dedupeKey);
  });

  it('still suppresses a replayed request', () => {
    // The instant comes from the `assignedAt` the transition wrote, not from a
    // fresh clock, so sending the same event twice produces the same key.
    expect(unassigned().dedupeKey).toBe(unassigned().dedupeKey);
    expect(unassigned().dedupeKey).toContain(MOMENT.toISOString());
  });
});

describe('a cancellation', () => {
  function cancelled(reason: string | null = 'العميل ألغى') {
    return orderCancelledNotification({
      orderId: ORDER,
      orderNumber: 'JK-2026-0042',
      courierId: DRIVER,
      reason,
    });
  }

  it('names the order and why', () => {
    expect(cancelled().titleAr).toBe('أُلغي الطلب');
    expect(cancelled().bodyAr).toContain('JK-2026-0042');
    expect(cancelled().bodyAr).toContain('العميل ألغى');
  });

  it('says so plainly when no reason was given', () => {
    expect(cancelled(null).bodyAr).toContain('لم تُذكر الأسباب');
  });

  it('sends the tap to the list, for the same reason an unassignment does', () => {
    expect(cancelled().data.screen).toBe('orders');
  });

  it('is keyed on the order and the driver, with no clock', () => {
    // An order is cancelled once. A second one of these would mean something is
    // wrong that a push cannot fix.
    expect(cancelled().dedupeKey).toBe(`order_cancelled:${ORDER}:${DRIVER}`);
  });
});

describe('the reply to a reported problem', () => {
  function update(overrides: { resolved?: boolean; resolution?: string | null } = {}) {
    return deliveryIssueUpdateNotification({
      issueId: 'issue-1',
      orderId: ORDER,
      orderNumber: 'JK-2026-0042',
      issueType: 'customer_unreachable',
      resolved: overrides.resolved ?? true,
      resolution:
        overrides.resolution === undefined
          ? 'تحدثنا مع العميل، سلّم الطلب للجار'
          : overrides.resolution,
    });
  }

  it('repeats what the driver reported, so the reply is legible on its own', () => {
    // A bare "تم الرد على ملاحظتك" on a lock screen is unreadable to a driver
    // who has filed two reports this hour.
    expect(update().bodyAr).toContain(DELIVERY_ISSUE_TYPE_LABELS_AR.customer_unreachable);
    expect(update().bodyAr).toContain('JK-2026-0042');
  });

  it('carries the employee’s own words when the report is closed', () => {
    expect(update().titleAr).toBe('تم الرد على ملاحظتك');
    expect(update().bodyAr).toContain('تحدثنا مع العميل، سلّم الطلب للجار');
  });

  it('says the report is closed even when nobody wrote anything', () => {
    expect(update({ resolution: null }).bodyAr).toContain('أُغلقت الملاحظة');
  });

  it('reads as work in hand when it is only acknowledged', () => {
    // The distinction the middle status exists for: a driver at a wrong address
    // needs to tell "nobody has looked" from "somebody is on the phone now".
    const acknowledged = update({ resolved: false, resolution: null });

    expect(acknowledged.titleAr).toBe('جارٍ معالجة ملاحظتك');
    expect(acknowledged.bodyAr).toContain('الفرع يتابع المشكلة');
  });

  it('sends the driver back to the order they reported from', () => {
    const { data } = update();

    expect(data.screen).toBe('order');
    expect(data.orderId).toBe(ORDER);
    expect(data.issueId).toBe('issue-1');
  });

  it('buzzes twice across acknowledge then resolve, and once per repeated save', () => {
    // Two different pieces of news, and an employee who saves the same step
    // twice is not news at all.
    expect(update({ resolved: false, resolution: null }).dedupeKey).not.toBe(update().dedupeKey);
    expect(update().dedupeKey).toBe(update().dedupeKey);
  });
});

describe('a cash settlement', () => {
  function settled() {
    return cashSettledNotification({
      settlementId: 'settlement-1',
      amount: 125_000,
      collectionCount: 4,
    });
  }

  it('is a receipt: the amount and how many collections it covers', () => {
    // The only notification about the driver's own liability. Until a
    // settlement exists the system records a named person as holding money.
    expect(settled().titleAr).toBe('تم استلام النقد منك');
    expect(settled().bodyAr).toBe('1250.00 ر.س • 4 تحصيل');
  });

  it('sends the tap to المستحقات, where the figure can be checked', () => {
    expect(settled().data.screen).toBe('earnings');
    expect(settled().data.amount).toBe('125000');
  });

  it('is keyed on the settlement, which happens once per handover', () => {
    expect(settled().dedupeKey).toBe('cash_settled:settlement-1');
  });
});
