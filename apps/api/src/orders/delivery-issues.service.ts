import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  deliveryIssueOpenKey,
  deliveryIssueUpdateNotification,
} from '@jack/contracts';
import type {
  ActOnDeliveryIssueInput,
  DeliveryIssueDto,
  DeliveryIssueQuery,
  Paginated,
  ReportDeliveryIssueInput,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { assertBranchAccess, branchFilterFor } from '../auth/branch-scope';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

/**
 * A driver reporting a problem, and a branch answering it.
 *
 * The most important thing in this file is a line of code that is not here.
 * Nothing in this service writes to `orders` or `deliveries`. A driver tapping
 * "تعذر التسليم" produces a row in `delivery_issues` and a line on a dispatch
 * screen, and the order is in exactly the status it was in a moment earlier.
 *
 * That is not caution, it is the feature. The alternative - a report that fails
 * or cancels the delivery it describes - sounds helpful and is how a driver
 * standing at the right door with a slow lift behind them watches an order
 * cancel itself. Stock goes back, the customer is refunded, and the two of them
 * are still standing there. Every one of these seven reports is something a
 * human in the branch should decide about, and the branch has the routes to do
 * it: `POST /orders/:id/actions` is one segment away from the screen that shows
 * these rows.
 *
 * Authorisation is split the same way the rest of the driver surface is split.
 * `report` and `listForDriver` take `RequestDriver` and filter on the courier
 * record the guard resolved, so there is no parameter a driver could send that
 * reaches another driver's work. The staff methods take `RequestUser` and go
 * through `branchFilterFor` and `assertBranchAccess`, so an employee sees their
 * own branch's reports and an admin sees all of them.
 */

const UNIQUE_VIOLATION = 'P2002';

const INCLUDE = {
  order: { select: { orderNumber: true } },
  courier: { select: { name: true } },
  handledBy: { select: { fullName: true } },
} satisfies Prisma.DeliveryIssueInclude;

type IssueRow = Prisma.DeliveryIssueGetPayload<{ include: typeof INCLUDE }>;

@Injectable()
export class DeliveryIssuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /* --------------------------------- driver --------------------------------- */

  /**
   * "Something is wrong with this delivery."
   *
   * The order is re-read against this driver's courier id and a miss is a 404,
   * which is the same answer `GET /driver/orders/:id` gives for somebody else's
   * order. A 403 would confirm that the id names a real delivery, and an id is
   * the only thing an attacker has.
   *
   * There is no status gate. A driver may report on an order the branch has
   * already cancelled or closed out, and that is deliberate: the most useful
   * report in the system is the one that explains why the thing that just
   * happened happened, and a server that refused it would be refusing evidence
   * on the grounds that it arrived late.
   *
   * The duplicate case is answered with the existing row rather than an error.
   * A driver whose request died in the dead spot outside a tower block and who
   * taps again has not done anything wrong, and a red banner would send them
   * looking for a member of staff about nothing. `openKey` makes the second
   * insert fail at the database, which is what makes this safe under two
   * genuinely simultaneous taps rather than merely usually safe.
   */
  async report(
    driver: RequestDriver,
    orderId: string,
    input: ReportDeliveryIssueInput,
  ): Promise<DeliveryIssueDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, delivery: { courierId: driver.id } },
      select: { id: true, branchId: true },
    });
    if (order === null) throw AppException.notFound('Order');

    const openKey = deliveryIssueOpenKey({ orderId, courierId: driver.id, type: input.type });

    try {
      const created = await this.prisma.deliveryIssue.create({
        data: {
          orderId,
          courierId: driver.id,
          // The order's branch, not the driver's. They are the same branch in
          // every ordinary case; where they are not - a courier record moved,
          // an order placed before a transfer - the report belongs on the
          // screen of the branch that owns the order.
          branchId: order.branchId,
          type: input.type,
          note: input.note ?? null,
          openKey,
        },
        include: INCLUDE,
      });
      return toDeliveryIssueDto(created);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;

      const existing = await this.prisma.deliveryIssue.findUnique({
        where: { openKey },
        include: INCLUDE,
      });
      // The row lost the race and then vanished, which means somebody resolved
      // it in the microseconds between. Re-raising is honest: the caller gets a
      // conflict rather than a fabricated success.
      if (existing === null) {
        throw AppException.conflict(
          ERROR_CODES.CONCURRENT_MODIFICATION,
          'The branch answered this report while you were sending it. Please try again.',
        );
      }
      return toDeliveryIssueDto(existing);
    }
  }

  /**
   * This driver's own reports, newest first.
   *
   * The app shows these under the order so a driver can see whether anybody has
   * picked their report up - which is the whole reason `acknowledged` exists as
   * a state. `branchId` and `courierId` in the query schema are ignored here:
   * the filter is the session's courier record, so there is nothing to send that
   * would widen it.
   */
  listForDriver(
    driver: RequestDriver,
    query: DeliveryIssueQuery,
  ): Promise<Paginated<DeliveryIssueDto>> {
    return this.page(
      {
        courierId: driver.id,
        ...(query.orderId === undefined ? {} : { orderId: query.orderId }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.type === undefined ? {} : { type: query.type }),
      },
      query,
    );
  }

  /* ---------------------------------- staff --------------------------------- */

  /**
   * The dispatch queue.
   *
   * `async` so that a scope refusal from `branchFilterFor` arrives as a
   * rejection rather than a synchronous throw out of a method whose signature
   * promises a promise.
   */
  async listForStaff(
    user: RequestUser,
    query: DeliveryIssueQuery,
  ): Promise<Paginated<DeliveryIssueDto>> {
    const scope = branchFilterFor(user);

    // An employee who names a branch is held to their own. Merging the pinned
    // filter last rather than trusting the query is what makes the order of
    // these two spreads a security property and not a style choice.
    return this.page(
      {
        ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
        ...(query.orderId === undefined ? {} : { orderId: query.orderId }),
        ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.type === undefined ? {} : { type: query.type }),
        ...scope,
      },
      query,
    );
  }

  /**
   * An employee saying they have it, or that it is dealt with.
   *
   * Both moves are guarded by the status they are moving *from*, inside the
   * `updateMany` rather than only in the read above it, so two dispatchers
   * answering the same report at the same instant cannot both succeed. The
   * second one is told the report is already handled, which is true and is the
   * one thing a retry must not do here: the first employee's words are the
   * record, and a second write would replace them with no trace that they
   * existed.
   *
   * Resolving clears `openKey`. That is what lets the same problem be reported
   * again next week - the unique index only binds while the column is non-null -
   * and it is why the column is nulled in the same statement that closes the
   * row, rather than by a later tidy-up that could fail on its own.
   *
   * The driver is told afterwards, outside the write. See `notifyReporter`.
   */
  async act(
    user: RequestUser,
    issueId: string,
    input: ActOnDeliveryIssueInput,
  ): Promise<DeliveryIssueDto> {
    const existing = await this.prisma.deliveryIssue.findUnique({
      where: { id: issueId },
      select: { branchId: true, status: true },
    });
    if (existing === null) throw AppException.notFound('Delivery issue');

    assertBranchAccess(user, existing.branchId);

    const now = new Date();
    const resolving = input.status === 'resolved';

    const moved = await this.prisma.deliveryIssue.updateMany({
      where: {
        id: issueId,
        status: resolving ? { in: ['open', 'acknowledged'] } : 'open',
      },
      data: resolving
        ? {
            status: 'resolved',
            resolution: input.resolution,
            resolvedAt: now,
            handledById: user.id,
            openKey: null,
            // Stamped on the way past if nobody ever pressed "قيد المعالجة".
            // Leaving it null would make a report answered in one step look
            // like one nobody read, which is the opposite of what happened.
            ...(existing.status === 'open' ? { acknowledgedAt: now } : {}),
          }
        : { status: 'acknowledged', acknowledgedAt: now, handledById: user.id },
    });

    if (moved.count !== 1) {
      throw AppException.conflict(
        ERROR_CODES.DELIVERY_ISSUE_ALREADY_HANDLED,
        resolving
          ? 'Another employee answered this report. Their reply stands; nothing was changed.'
          : 'This report has already been picked up.',
      );
    }

    const issue = await this.prisma.deliveryIssue.findUniqueOrThrow({
      where: { id: issueId },
      include: INCLUDE,
    });

    await this.notifyReporter(issue);
    return toDeliveryIssueDto(issue);
  }

  /* -------------------------------- internals ------------------------------- */

  /**
   * Closes the loop on the driver's phone.
   *
   * Sent after the write has committed, never from inside it, for the reason
   * every other push in this codebase is: a buzz cannot be rolled back, and a
   * driver told their problem was solved by a transaction that then failed has
   * been told something false.
   *
   * Best effort by construction. `notify` neither throws nor blocks on
   * delivery, and the reply is already on the order screen the next time the
   * app asks - so a dispatcher never sees an error about a notification, and a
   * driver with push switched off still finds out.
   *
   * An external courier has no account and nothing happens. The employee who is
   * dealing with their report is expected to be on the phone to them already,
   * which is how that rider reported it in the first place.
   */
  private async notifyReporter(issue: IssueRow): Promise<void> {
    const courier = await this.prisma.courier.findUnique({
      where: { id: issue.courierId },
      select: { userId: true },
    });
    if (courier?.userId == null) return;

    await this.notifications.notify(
      courier.userId,
      deliveryIssueUpdateNotification({
        issueId: issue.id,
        orderId: issue.orderId,
        orderNumber: issue.order.orderNumber,
        issueType: issue.type,
        resolved: issue.status === 'resolved',
        resolution: issue.resolution,
      }),
    );
  }

  /**
   * Oldest first, which is the opposite of every other list in this codebase.
   *
   * Those are histories and the newest row is the interesting one. This is a
   * queue of people waiting for an answer, and the driver who has been waiting
   * longest is the one a dispatcher should deal with next. A newest-first
   * version of this screen quietly starves the bottom of the list.
   */
  private async page(
    where: Prisma.DeliveryIssueWhereInput,
    query: DeliveryIssueQuery,
  ): Promise<Paginated<DeliveryIssueDto>> {
    const [rows, total] = await Promise.all([
      this.prisma.deliveryIssue.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.deliveryIssue.count({ where }),
    ]);

    return {
      items: rows.map(toDeliveryIssueDto),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }
}

function toDeliveryIssueDto(row: IssueRow): DeliveryIssueDto {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    branchId: row.branchId,
    courierId: row.courierId,
    courierName: row.courier.name,
    type: row.type,
    note: row.note,
    status: row.status,
    handledByName: row.handledBy?.fullName ?? null,
    resolution: row.resolution,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The `openKey` index, recognised without importing Prisma's error class.
 *
 * A structural check rather than `instanceof`: the thrown object crosses a
 * package boundary, and a duplicated `@prisma/client` in a workspace install
 * makes `instanceof` false for an error that is unmistakably a P2002.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === UNIQUE_VIOLATION
  );
}
