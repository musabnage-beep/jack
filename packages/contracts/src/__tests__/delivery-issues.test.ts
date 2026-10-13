import { describe, expect, it } from 'vitest';

import {
  DELIVERY_ISSUE_STATUSES,
  DELIVERY_ISSUE_STATUS_LABELS_AR,
  DELIVERY_ISSUE_TYPES,
  DELIVERY_ISSUE_TYPE_LABELS_AR,
  deliveryIssueOpenKey,
  isDeliveryIssueOpen,
} from '../delivery-issues.js';
import { actOnDeliveryIssueSchema, reportDeliveryIssueSchema } from '../schemas/delivery-issue.js';

const ORDER = '55555555-5555-5555-5555-555555555555';
const DRIVER = '66666666-6666-6666-6666-666666666666';

describe('the seven things that go wrong', () => {
  it('are the seven the brief names, in the order a driver reads them', () => {
    expect(DELIVERY_ISSUE_TYPES).toEqual([
      'customer_unreachable',
      'wrong_address',
      'customer_postponed',
      'store_delayed',
      'delivery_attempt_failed',
      'order_problem',
      'other',
    ]);
  });

  it('each have Arabic the driver app and both dashboards print identically', () => {
    // One table, not three. A report that reads "العميل لا يرد" to the driver
    // and something else to the dispatcher they are on the phone to is the one
    // discrepancy this feature cannot afford.
    for (const type of DELIVERY_ISSUE_TYPES) {
      expect(DELIVERY_ISSUE_TYPE_LABELS_AR[type].length).toBeGreaterThan(0);
    }

    expect(DELIVERY_ISSUE_TYPE_LABELS_AR.customer_unreachable).toBe('العميل لا يرد');
    expect(DELIVERY_ISSUE_TYPE_LABELS_AR.other).toBe('مشكلة أخرى');
  });

  it('offer no way to cancel, fail or release an order', () => {
    // The temptation is obvious and it is the worst thing this feature could
    // do: a driver at the right door with a sleeping baby inside would watch
    // the order cancel itself on a timer nobody pressed.
    expect(DELIVERY_ISSUE_TYPES).not.toContain('cancel');
    expect(DELIVERY_ISSUE_STATUSES).not.toContain('cancelled');
    expect(DELIVERY_ISSUE_STATUSES).not.toContain('failed');
  });
});

describe('the three statuses', () => {
  it('keep the middle one, which is the whole point', () => {
    // Without `acknowledged` a driver waiting at a wrong address cannot tell
    // "nobody has looked" from "somebody is on the phone right now", and the
    // only thing they can do about that ambiguity is report it again.
    expect(DELIVERY_ISSUE_STATUSES).toEqual(['open', 'acknowledged', 'resolved']);
    expect(DELIVERY_ISSUE_STATUS_LABELS_AR.acknowledged).toBe('قيد المعالجة');
  });

  it('count an acknowledged report as still needing a human', () => {
    expect(isDeliveryIssueOpen('open')).toBe(true);
    expect(isDeliveryIssueOpen('acknowledged')).toBe(true);
    expect(isDeliveryIssueOpen('resolved')).toBe(false);
  });
});

describe('the open key', () => {
  it('allows one open report of one kind per driver per order', () => {
    expect(deliveryIssueOpenKey({ orderId: ORDER, courierId: DRIVER, type: 'wrong_address' })).toBe(
      deliveryIssueOpenKey({ orderId: ORDER, courierId: DRIVER, type: 'wrong_address' }),
    );
  });

  it('carries no timestamp, which is what makes a double tap harmless', () => {
    expect(deliveryIssueOpenKey({ orderId: ORDER, courierId: DRIVER, type: 'wrong_address' })).toBe(
      `${ORDER}:${DRIVER}:wrong_address`,
    );
  });

  it('separates two problems with the same order and driver', () => {
    // A late store and an unreachable customer are two things a dispatcher
    // needs to see, even when one driver reports both on one delivery.
    expect(
      deliveryIssueOpenKey({ orderId: ORDER, courierId: DRIVER, type: 'store_delayed' }),
    ).not.toBe(
      deliveryIssueOpenKey({ orderId: ORDER, courierId: DRIVER, type: 'customer_unreachable' }),
    );
  });

  it('separates two drivers reporting the same thing about one order', () => {
    expect(
      deliveryIssueOpenKey({ orderId: ORDER, courierId: 'courier-a', type: 'wrong_address' }),
    ).not.toBe(
      deliveryIssueOpenKey({ orderId: ORDER, courierId: 'courier-b', type: 'wrong_address' }),
    );
  });
});

describe('reporting a problem', () => {
  it('takes the type alone for the six that say the thing themselves', () => {
    // A mandatory box on a motorbike in the rain produces "aa" rather than
    // information.
    expect(reportDeliveryIssueSchema.safeParse({ type: 'customer_unreachable' }).success).toBe(
      true,
    );
  });

  it('refuses a bare "مشكلة أخرى"', () => {
    // The type says nothing at all here, so an empty note leaves a dispatcher
    // with a row they cannot act on.
    const result = reportDeliveryIssueSchema.safeParse({ type: 'other' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['note']);
  });

  it('refuses a two-character note on "مشكلة أخرى"', () => {
    expect(reportDeliveryIssueSchema.safeParse({ type: 'other', note: 'aa' }).success).toBe(false);
    expect(reportDeliveryIssueSchema.safeParse({ type: 'other', note: '   x  ' }).success).toBe(
      false,
    );
  });

  it('accepts "مشكلة أخرى" once there is something to read', () => {
    expect(
      reportDeliveryIssueSchema.safeParse({
        type: 'other',
        note: 'الشقة ٤ فاضية والجرس لا يعمل',
      }).success,
    ).toBe(true);
  });

  it('refuses an invented type', () => {
    expect(reportDeliveryIssueSchema.safeParse({ type: 'customer_rude' }).success).toBe(false);
  });

  it('takes no order and no driver from the client', () => {
    // Both are facts the server already knows - the order is in the path, the
    // driver is in the token - and accepting either here would be accepting a
    // claim instead of checking one.
    const parsed = reportDeliveryIssueSchema.parse({
      type: 'wrong_address',
      orderId: ORDER,
      courierId: 'somebody-else',
    });

    expect(parsed).not.toHaveProperty('orderId');
    expect(parsed).not.toHaveProperty('courierId');
  });
});

describe('answering a problem', () => {
  it('lets an employee say "I have this" with no words at all', () => {
    expect(actOnDeliveryIssueSchema.safeParse({ status: 'acknowledged' }).success).toBe(true);
  });

  it('refuses a resolution attached to an acknowledgement', () => {
    // Which is the rule that keeps "I have this" from quietly becoming "and
    // here is the answer", with nothing sent to the driver either way.
    expect(
      actOnDeliveryIssueSchema.safeParse({
        status: 'acknowledged',
        resolution: 'تحدثنا مع العميل',
      }).success,
    ).toBe(false);
  });

  it('refuses to close a report with nothing written beside it', () => {
    // A month later, a closed report with no words is indistinguishable from
    // one nobody ever read.
    expect(actOnDeliveryIssueSchema.safeParse({ status: 'resolved' }).success).toBe(false);
    expect(
      actOnDeliveryIssueSchema.safeParse({ status: 'resolved', resolution: 'ok' }).success,
    ).toBe(false);
  });

  it('closes it with the words that reach the driver', () => {
    const result = actOnDeliveryIssueSchema.safeParse({
      status: 'resolved',
      resolution: '  تحدثنا مع العميل، سلّم الطلب للجار  ',
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      status: 'resolved',
      resolution: 'تحدثنا مع العميل، سلّم الطلب للجار',
    });
  });

  it('cannot put a resolved report back to open', () => {
    // The row is the branch's record of what the driver said and when somebody
    // answered. An issue that can be re-opened is an issue whose history is a
    // guess.
    expect(actOnDeliveryIssueSchema.safeParse({ status: 'open' }).success).toBe(false);
  });
});
