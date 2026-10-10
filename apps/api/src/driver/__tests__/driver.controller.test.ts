import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CodCollectionDto,
  CollectionQuery,
  DeliveryIssueDto,
  DeliveryIssueQuery,
  DriverEarningsSummaryDto,
  DriverOrderActionInput,
  OrderDto,
  Paginated,
} from '@jack/contracts';

import { AppException } from '../../common/errors/app.exception';
import { DriverController } from '../driver.controller';
import type { DeliveryIssuesService } from '../../orders/delivery-issues.service';
import type { DeliveryVerificationService } from '../../orders/delivery-verification.service';
import type { DriverService } from '../driver.service';
import type { FinanceService } from '../../finance/finance.service';
import type { IdempotencyService } from '../../common/idempotency/idempotency.service';
import type { OrdersService } from '../../orders/orders.service';
import type { RequestDriver, RequestUser } from '../../auth/auth.types';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';

const user = { id: 'user-1', role: 'driver' } as RequestUser;
const driver = { id: 'courier-1', branchId: 'branch-1' } as RequestDriver;

const pickedUp = { id: ORDER_ID, status: 'picked_up' } as OrderDto;
const replayed = { id: ORDER_ID, status: 'out_for_delivery' } as OrderDto;

const body: DriverOrderActionInput = { action: 'mark_picked_up' };

function build() {
  const orders = { actAsDriver: vi.fn().mockResolvedValue(pickedUp) };
  const verification = { reissue: vi.fn() };
  const idempotency = {
    claim: vi.fn(),
    complete: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
  };

  const finance = {
    summaryForDriver: vi.fn(),
    listCollectionsForDriver: vi.fn(),
    listSettlementsForDriver: vi.fn(),
  };

  const issues = { report: vi.fn(), listForDriver: vi.fn() };

  const controller = new DriverController(
    {} as DriverService,
    orders as unknown as OrdersService,
    verification as unknown as DeliveryVerificationService,
    issues as unknown as DeliveryIssuesService,
    finance as unknown as FinanceService,
    idempotency as unknown as IdempotencyService,
  );

  return { controller, orders, verification, issues, finance, idempotency };
}

/**
 * The brief asks for protection against a double tap, a retry, a timeout and a
 * repeated request. Those are four names for two different situations, and the
 * endpoint answers them with two different mechanisms.
 *
 * The first is a repeat of something that already *finished*, and it is caught
 * by the order's own status inside `actAsDriver` - no client cooperation
 * required, which matters because the app on an old build sends no key at all.
 * These tests cover the second: a repeat that arrives while the first attempt
 * is still in flight, where status cannot help because nothing has committed.
 */
describe('reporting a delivery step twice', () => {
  let harness: ReturnType<typeof build>;

  beforeEach(() => {
    harness = build();
  });

  it('works with no key at all, because the key is not the safety net', async () => {
    // A driver whose build predates idempotency headers must still be able to
    // report a delivery. Demanding a key would strand them.
    const result = await harness.controller.act(user, driver, ORDER_ID, body);

    expect(result).toBe(pickedUp);
    expect(harness.idempotency.claim).not.toHaveBeenCalled();
  });

  it.each(['', '   '])('treats a blank key as no key rather than as one', async (key) => {
    await harness.controller.act(user, driver, ORDER_ID, body, key);

    expect(harness.idempotency.claim).not.toHaveBeenCalled();
    expect(harness.orders.actAsDriver).toHaveBeenCalledOnce();
  });

  it('does the work once and stores the answer against the key', async () => {
    harness.idempotency.claim.mockResolvedValue({ replayed: false, claimId: 'claim-1' });

    const result = await harness.controller.act(user, driver, ORDER_ID, body, 'tap-1');

    expect(result).toBe(pickedUp);
    expect(harness.orders.actAsDriver).toHaveBeenCalledWith(driver, user.id, ORDER_ID, body);
    expect(harness.idempotency.complete).toHaveBeenCalledWith(
      'claim-1',
      expect.any(Number),
      pickedUp,
    );
  });

  it('returns the stored answer on a replay without touching the order', async () => {
    harness.idempotency.claim.mockResolvedValue({
      replayed: true,
      status: 201,
      body: replayed,
    });

    const result = await harness.controller.act(user, driver, ORDER_ID, body, 'tap-1');

    expect(result).toBe(replayed);
    expect(harness.orders.actAsDriver).not.toHaveBeenCalled();
  });

  it('scopes the key to the one order, so two orders never share a claim', async () => {
    // A driver app that reuses a key across the two orders in its queue would
    // otherwise get the first order's answer for the second one.
    harness.idempotency.claim.mockResolvedValue({ replayed: false, claimId: 'claim-1' });

    await harness.controller.act(user, driver, ORDER_ID, body, 'tap-1');

    expect(harness.idempotency.claim).toHaveBeenCalledWith({
      key: 'tap-1',
      userId: user.id,
      endpoint: `POST /driver/orders/${ORDER_ID}/actions`,
      body,
    });
  });

  it('releases the key when the step is refused', async () => {
    // The branch cancelled the order mid-tap. The driver now needs to report
    // what actually happened, on the same key their app generated for this tap.
    const refusal = AppException.conflict('ILLEGAL_STATUS_TRANSITION', 'nope');
    harness.idempotency.claim.mockResolvedValue({ replayed: false, claimId: 'claim-1' });
    harness.orders.actAsDriver.mockRejectedValue(refusal);

    await expect(harness.controller.act(user, driver, ORDER_ID, body, 'tap-1')).rejects.toBe(
      refusal,
    );

    expect(harness.idempotency.release).toHaveBeenCalledWith('claim-1');
    expect(harness.idempotency.complete).not.toHaveBeenCalled();
  });

  it('never reports success for a step the server refused', async () => {
    // The brief's offline rule, at the one layer that could break it: the error
    // propagates, so no code path returns an order the transition did not
    // produce.
    harness.orders.actAsDriver.mockRejectedValue(AppException.notFound('Order'));

    await expect(harness.controller.act(user, driver, ORDER_ID, body)).rejects.toThrow();
  });
});

/**
 * Which driver is acting is taken from the session on every route here. These
 * assert the shape rather than the guard - the guard has its own tests - but
 * the shape is what makes the guard the only answer.
 */
describe('the routes', () => {
  it('passes the session driver, never anything from the request', async () => {
    const { controller, orders } = build();

    await controller.act(user, driver, ORDER_ID, body);

    const [passedDriver] = orders.actAsDriver.mock.calls[0]!;
    expect(passedDriver).toBe(driver);
  });

  it('separates the actor from the owner, because they are different facts', async () => {
    // `user.id` is who the audit trail names; `driver` is whose order it is.
    const { controller, orders } = build();

    await controller.act(user, driver, ORDER_ID, body);

    expect(orders.actAsDriver).toHaveBeenCalledWith(driver, 'user-1', ORDER_ID, body);
  });
});

describe('asking for a fresh delivery code', () => {
  it('names the session driver, so one driver cannot resend on another one', async () => {
    const { controller, verification } = build();
    const issued = { orderId: ORDER_ID, expiresAt: '2026-03-01T12:30:00.000Z' };
    verification.reissue.mockResolvedValue(issued);

    await expect(controller.reissueDeliveryCode(driver, ORDER_ID)).resolves.toBe(issued);

    expect(verification.reissue).toHaveBeenCalledWith(driver, ORDER_ID);
  });

  it('claims no idempotency key, because the cooldown is the limit here', async () => {
    // A key would make a repeat cheap - replay the stored answer, no new code -
    // and the whole point of the cooldown is that a repeat is *not* free. Rate
    // limiting a four-digit code is the defence; deduplicating it is not.
    const { controller, verification, idempotency } = build();
    verification.reissue.mockResolvedValue({
      orderId: ORDER_ID,
      expiresAt: '2026-03-01T12:30:00.000Z',
    });

    await controller.reissueDeliveryCode(driver, ORDER_ID);

    expect(idempotency.claim).not.toHaveBeenCalled();
  });

  it('lets the refusal through rather than answering with a stale expiry', async () => {
    // Inside the cooldown the driver must see the wait. An expiry returned here
    // would put a keypad back on screen for a code nobody was sent.
    const { controller, verification } = build();
    const refusal = AppException.conflict(
      'RATE_LIMIT_EXCEEDED',
      'Wait 42 seconds before asking for another code.',
    );
    verification.reissue.mockRejectedValue(refusal);

    await expect(controller.reissueDeliveryCode(driver, ORDER_ID)).rejects.toBe(refusal);
  });
});

/**
 * Reporting a problem.
 *
 * The brief is explicit that a report must not cancel an order, and the
 * strongest statement of that at this layer is what the route is *not* wired
 * to: `OrdersService` is in this controller and the issue routes never touch
 * it.
 */
describe('a driver reporting a delivery problem', () => {
  const issue = { id: 'issue-1' } as DeliveryIssueDto;

  it('names the session driver and the order from the path, and nothing else', async () => {
    const { controller, issues } = build();
    issues.report.mockResolvedValue(issue);

    await expect(
      controller.reportIssue(driver, ORDER_ID, { type: 'customer_unreachable' }),
    ).resolves.toBe(issue);

    expect(issues.report).toHaveBeenCalledWith(driver, ORDER_ID, {
      type: 'customer_unreachable',
    });
  });

  it('does not advance or cancel the order it describes', async () => {
    // The whole point of the feature. A driver stuck at a door reports it and
    // is still holding the delivery afterwards.
    const { controller, issues, orders } = build();
    issues.report.mockResolvedValue(issue);

    await controller.reportIssue(driver, ORDER_ID, {
      type: 'delivery_attempt_failed',
      note: 'لا يوجد أحد في الشقة',
    });

    expect(orders.actAsDriver).not.toHaveBeenCalled();
  });

  it('reads back only this driver\u2019s reports, whoever the query names', async () => {
    const { controller, issues } = build();
    const page = {} as Paginated<DeliveryIssueDto>;
    issues.listForDriver.mockResolvedValue(page);

    const forged = {
      page: 1,
      limit: 20,
      courierId: '99999999-9999-4999-8999-999999999999',
    } as DeliveryIssueQuery;

    await expect(controller.listIssues(driver, forged)).resolves.toBe(page);

    expect(issues.listForDriver).toHaveBeenCalledWith(driver, forged);
  });
});

/**
 * The money routes, which are the ones where naming the wrong person is not an
 * inconvenience but a leak of somebody's pay and somebody's debt.
 *
 * All three tests assert the same thing from three angles: the courier these
 * endpoints answer for is the one the guard resolved, and there is no argument
 * through which a client could nominate another.
 */
describe('a driver reading their own money', () => {
  const summary = {} as DriverEarningsSummaryDto;
  const empty = {} as Paginated<CodCollectionDto>;

  it('summarises the session driver, with no id in the request at all', async () => {
    const { controller, finance } = build();
    finance.summaryForDriver.mockResolvedValue(summary);

    await controller.earningsSummary(driver, {});

    expect(finance.summaryForDriver).toHaveBeenCalledWith(driver, undefined);
  });

  it('passes the clock override through, which is all the query carries', async () => {
    const { controller, finance } = build();
    finance.summaryForDriver.mockResolvedValue(summary);

    await controller.earningsSummary(driver, { asOf: '2026-03-10T12:00:00.000Z' });

    expect(finance.summaryForDriver).toHaveBeenCalledWith(driver, '2026-03-10T12:00:00.000Z');
  });

  it('hands collections and settlements the courier record, never the query', async () => {
    // The shared query schema accepts a `courierId` because branch staff send
    // one. Here it travels no further than the service, which scopes on the
    // first argument - so a driver who forges the field reads their own rows.
    const { controller, finance } = build();
    finance.listCollectionsForDriver.mockResolvedValue(empty);
    finance.listSettlementsForDriver.mockResolvedValue(empty);

    const forged = {
      page: 1,
      limit: 20,
      courierId: '99999999-9999-4999-8999-999999999999',
    } as CollectionQuery;

    await controller.collections(driver, forged);
    await controller.settlements(driver, forged);

    expect(finance.listCollectionsForDriver).toHaveBeenCalledWith(driver, forged);
    expect(finance.listSettlementsForDriver).toHaveBeenCalledWith(driver, forged);
  });
});
