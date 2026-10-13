import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  collectionQuerySchema,
  deliveryIssueQuerySchema,
  driverEarningsQuerySchema,
  driverOrderActionSchema,
  driverOrderQuerySchema,
  driverShiftSchema,
  earningsSummaryQuerySchema,
  reportDeliveryIssueSchema,
  settlementQuerySchema,
  type CashSettlementDto,
  type CodCollectionDto,
  type CollectionQuery,
  type DeliveryIssueDto,
  type DeliveryIssueQuery,
  type DriverEarningsDto,
  type DriverEarningsQuery,
  type DriverEarningsSummaryDto,
  type DriverOrderActionInput,
  type DriverOrderQuery,
  type DeliveryCodeIssuedDto,
  type DriverProfileDto,
  type DriverShiftInput,
  type EarningsSummaryQuery,
  type OrderDto,
  type Paginated,
  type ReportDeliveryIssueInput,
  type SettlementQuery,
} from '@jack/contracts';

import { CurrentDriver, CurrentUser, Roles } from '../auth/decorators';
import { DeliveryIssuesService } from '../orders/delivery-issues.service';
import { DeliveryVerificationService } from '../orders/delivery-verification.service';
import { DriverService } from './driver.service';
import { FinanceService } from '../finance/finance.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { OrdersService } from '../orders/orders.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

/** The key's scope. One per order, so two orders never share a claim. */
function actionEndpoint(orderId: string): string {
  return `POST /driver/orders/${orderId}/actions`;
}

/**
 * Everything the Driver App is allowed to reach.
 *
 * Read the routes and notice what none of them take: there is no driver id
 * anywhere, in a path, a query or a body. Every one of them is scoped by
 * `@CurrentDriver()`, which is the courier record the guard resolved from the
 * session. A driver asking for "orders" is asking for *their* orders because
 * there is no way to phrase the other question.
 *
 * `@Roles('driver')` sits on the class, so an employee or an admin reaching in
 * here is refused too. That is deliberate rather than an oversight: a dispatcher
 * who needs to see a driver's work looks at the branch queue in the Employee
 * Dashboard, which is scoped by branch and shows the courier on each order.
 * Giving staff a second, driver-shaped view of the same data would be two
 * answers to one question.
 *
 * Orders are served by `OrdersService`, the same object the customer and staff
 * controllers use. There is no parallel order pipeline for drivers: a status
 * change from here locks the same row, resolves through the same state machine
 * and writes the same audit event as one from the dashboard.
 */
@ApiBearerAuth()
@ApiTags('driver')
@Roles('driver')
@Controller('driver')
export class DriverController {
  constructor(
    private readonly drivers: DriverService,
    private readonly orders: OrdersService,
    private readonly verification: DeliveryVerificationService,
    private readonly issues: DeliveryIssuesService,
    private readonly finance: FinanceService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /* -------------------------------- identity ------------------------------- */

  @Get('me')
  me(@CurrentDriver() driver: RequestDriver): Promise<DriverProfileDto> {
    return this.drivers.profile(driver);
  }

  /**
   * Start or end a shift.
   *
   * The body is `{ action }` and never `{ availability }`. A server that
   * accepted a state would be letting the phone in the driver's pocket declare
   * the fact dispatch depends on; a server that accepts an intent gets to decide
   * whether it is allowed and what the result is.
   */
  @Patch('me/availability')
  changeShift(
    @CurrentDriver() driver: RequestDriver,
    @Body(zodBody(driverShiftSchema)) body: DriverShiftInput,
  ): Promise<DriverProfileDto> {
    return this.drivers.changeShift(driver, body);
  }

  /**
   * "Still here." Answers the whole profile so the app can reconcile a state an
   * employee changed while the screen was idle, in the request it was already
   * making anyway.
   */
  @Post('me/heartbeat')
  heartbeat(@CurrentDriver() driver: RequestDriver): Promise<DriverProfileDto> {
    return this.drivers.heartbeat(driver);
  }

  /* --------------------------------- orders -------------------------------- */

  @Get('orders')
  listOrders(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(driverOrderQuerySchema)) query: DriverOrderQuery,
  ): Promise<Paginated<OrderDto>> {
    return this.orders.listForDriver(driver, query);
  }

  @Get('orders/:orderId')
  findOrder(
    @CurrentDriver() driver: RequestDriver,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<OrderDto> {
    return this.orders.findOneForDriver(driver, orderId);
  }

  /**
   * Report a delivery step.
   *
   * `user.id` is the actor written to the audit trail and `driver` is the
   * ownership check; they are different things and both come from the session.
   *
   * `Idempotency-Key` is honoured but not required, and the difference from
   * checkout is deliberate. Checkout demands one because a repeat there creates
   * a second order out of nothing. Here a repeat is a repeat of something that
   * already happened, and the service recognises it from the order's own status
   * without any help from the client - so a key is an optimisation, not the
   * safety net. Demanding one would only mean a driver on an old build could not
   * report a delivery at all.
   *
   * What the key buys is the narrow case status cannot answer: the reply to the
   * first attempt was lost, and the retry arrives while that attempt is still
   * running. Status says the step has not happened yet, because it has not
   * committed yet; the key says "this exact request is already in flight" and
   * the driver waits instead of queueing a second transition behind the first.
   */
  @Post('orders/:orderId/actions')
  async act(
    @CurrentUser() user: RequestUser,
    @CurrentDriver() driver: RequestDriver,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(zodBody(driverOrderActionSchema)) body: DriverOrderActionInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<OrderDto> {
    const key = idempotencyKey?.trim();
    if (!key) return this.orders.actAsDriver(driver, user.id, orderId, body);

    const claim = await this.idempotency.claim<OrderDto>({
      key,
      userId: user.id,
      endpoint: actionEndpoint(orderId),
      body,
    });

    if (claim.replayed) return claim.body;

    try {
      const order = await this.orders.actAsDriver(driver, user.id, orderId, body);
      await this.idempotency.complete(claim.claimId, HttpStatus.CREATED, order);
      return order;
    } catch (error) {
      // A refused step must not hold the key. A driver whose "delivered" was
      // rejected because the branch had just cancelled the order needs to be
      // able to report what actually happened, on the same key their app
      // generated for this tap.
      await this.idempotency.release(claim.claimId);
      throw error;
    }
  }

  /**
   * "Send them a new code."
   *
   * The driver's escape hatch for the doorstep that did not go to plan: the
   * customer closed the app, or read it out wrong five times, or the lift took
   * longer than the code lived. Without this a driver in that position has no
   * move left except ringing the branch to close the order out for them, which
   * would make the fallback the normal path and the code theatre.
   *
   * It answers the expiry and not the code. The driver's app needs to know how
   * long to keep a keypad on screen; the one thing it must never learn is what
   * to type into it. The code goes to the customer's own app, and the push that
   * nudges them to open it does not carry it either.
   *
   * No idempotency key. A repeat is not harmful here - it is the cooldown's
   * problem, and the cooldown is the defence that makes a four-digit code
   * defensible at all.
   */
  @Post('orders/:orderId/delivery-code')
  reissueDeliveryCode(
    @CurrentDriver() driver: RequestDriver,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<DeliveryCodeIssuedDto> {
    return this.verification.reissue(driver, orderId);
  }

  /* --------------------------------- issues -------------------------------- */

  /**
   * "Something is wrong with this delivery."
   *
   * This route does not change the order, and that is the whole design rather
   * than a limitation - see `DeliveryIssuesService`. A driver who reports
   * "العميل لا يرد" is still holding the order and is still expected to be
   * holding it a minute later; what they have done is put a line on a dispatch
   * screen so a human can ring the customer while they wait.
   *
   * Declared above `GET issues` is unnecessary here - the paths do not overlap -
   * but it is placed first because it is the route that matters: the read exists
   * to show the driver that the report landed.
   *
   * No idempotency key, and unlike `POST actions` not even an optional one. The
   * duplicate rule lives in the database: one open report of one kind per driver
   * per order, enforced by a unique index, answered with the row that already
   * exists. A key would protect the same thing less well, because it would only
   * recognise the retry that reused it.
   */
  @Post('orders/:orderId/issues')
  reportIssue(
    @CurrentDriver() driver: RequestDriver,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(zodBody(reportDeliveryIssueSchema)) body: ReportDeliveryIssueInput,
  ): Promise<DeliveryIssueDto> {
    return this.issues.report(driver, orderId, body);
  }

  /**
   * What this driver has reported, and what the branch said back.
   *
   * Scoped by `@CurrentDriver()` like everything else here, so the `branchId`
   * and `courierId` the shared query schema allows are ignored. The app filters
   * by `orderId` to show a report under the order it belongs to.
   */
  @Get('issues')
  listIssues(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(deliveryIssueQuerySchema)) query: DeliveryIssueQuery,
  ): Promise<Paginated<DeliveryIssueDto>> {
    return this.issues.listForDriver(driver, query);
  }

  /* -------------------------------- earnings ------------------------------- */

  /**
   * Aggregated in SQL over delivered orders only, so the figure does not depend
   * on how many pages of history the app happened to fetch.
   */
  @Get('earnings')
  earnings(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(driverEarningsQuerySchema)) query: DriverEarningsQuery,
  ): Promise<DriverEarningsDto> {
    return this.orders.earningsForDriver(driver, query);
  }

  /**
   * The home screen's three figures, plus the cash in this driver's pocket.
   *
   * Declared after `GET earnings` so neither shadows the other, and kept
   * separate from it rather than replacing it. `GET earnings` answers an
   * arbitrary range, which is what a driver checking a specific past week
   * wants; this answers the three windows the app opens on, computed against
   * Riyadh midnights so "today" is the driver's today and not the container's.
   *
   * `cashInHand` is in here and in none of the windows. It is every unsettled
   * collection they hold whenever it was taken, because that is the figure they
   * owe the branch tonight.
   */
  @Get('earnings/summary')
  earningsSummary(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(earningsSummaryQuerySchema)) query: EarningsSummaryQuery,
  ): Promise<DriverEarningsSummaryDto> {
    return this.finance.summaryForDriver(driver, query.asOf);
  }

  /* ---------------------------------- cash --------------------------------- */

  /**
   * The cash this driver has taken, order by order.
   *
   * Read-only, and there is no sibling route that writes one. A collection is
   * filed by the server in the same transaction that marks the order delivered,
   * so there is nothing for the app to report; and a driver who could edit the
   * amount afterwards could reduce it, which is the entire reason the figure is
   * recorded at the moment of handover rather than at the end of a shift.
   *
   * `branchId` and `courierId` in the query schema are ignored here - the
   * service scopes on the session's courier record - so a driver cannot widen
   * this to another driver's cash by sending either.
   */
  @Get('collections')
  collections(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(collectionQuerySchema)) query: CollectionQuery,
  ): Promise<Paginated<CodCollectionDto>> {
    return this.finance.listCollectionsForDriver(driver, query);
  }

  /**
   * Receipts. Proof, in the driver's own app, that a branch said the cash was
   * counted - which is what they need when a figure is disputed weeks later and
   * the only other record is in a drawer at the branch.
   *
   * Read-only for the same reason as above, and more sharply: a settlement is a
   * branch employee's statement about a count they performed. A driver writing
   * one would be signing for their own money.
   */
  @Get('settlements')
  settlements(
    @CurrentDriver() driver: RequestDriver,
    @Query(zodQuery(settlementQuerySchema)) query: SettlementQuery,
  ): Promise<Paginated<CashSettlementDto>> {
    return this.finance.listSettlementsForDriver(driver, query);
  }
}
