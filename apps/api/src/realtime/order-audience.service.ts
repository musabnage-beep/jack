import { Injectable } from '@nestjs/common';

import { PrismaService } from '../common/prisma/prisma.service';
import type { RequestUser } from '../auth/auth.types';

/**
 * The audience for one order, and the one definition of who belongs to it.
 *
 * Both doors ask this: the socket, before it lets a client into an order's room,
 * and the REST read, before it answers with a driver's position. They have to
 * agree, because a check that lived only on the REST side would make the socket
 * a way around it.
 *
 * Four kinds of caller, and the reasoning for each is different:
 *
 *   - the **customer** who placed it. Their own order and nobody else's, matched
 *     on `Order.customerId`, which is the id the session resolved and never one
 *     the client sent.
 *   - **branch staff**, for orders in their own branch. An employee at another
 *     branch is refused for the same reason they are refused the order itself.
 *   - **administrators**, everywhere. This is the only unscoped case.
 *   - the **driver** carrying it, which matters because a driver's own app reads
 *     the same endpoint to confirm what the server thinks it knows about them.
 *
 * An order nobody may see returns the same answer as an order that does not
 * exist. Confirming that a row exists is itself a leak: a customer who could
 * tell "not yours" from "no such order" could walk the id space and count the
 * shop's trade.
 */
@Injectable()
export class OrderAudienceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Whether this principal may watch this order move.
   *
   * Returns a boolean rather than throwing, because the socket's answer to a
   * refused watch is an ack with `ok: false` and not a disconnection. The usual
   * cause is a screen someone left open while the order was reassigned, which is
   * not misbehaviour and must not cost them the sockets they already hold.
   */
  async mayWatch(user: RequestUser, orderId: string): Promise<boolean> {
    if (user.role === 'admin') {
      const exists = await this.prisma.order.count({ where: { id: orderId } });
      return exists > 0;
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        customerId: true,
        branchId: true,
        delivery: { select: { courierId: true } },
      },
    });
    if (order === null) return false;

    if (user.role === 'customer') return order.customerId === user.id;

    if (user.role === 'employee' || user.role === 'branch_manager') {
      return user.branchId !== null && user.branchId === order.branchId;
    }

    // A driver sees the order they are carrying, and only while they carry it.
    // `driver.id` is the courier row the guard resolved from the session, so
    // this compares two server-side facts.
    if (user.role === 'driver') {
      return user.driver !== null && order.delivery?.courierId === user.driver.id;
    }

    return false;
  }
}
