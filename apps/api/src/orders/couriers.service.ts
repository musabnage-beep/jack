import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DRIVER_HELD_STATUSES, ERROR_CODES, isStale, resolveAssignment } from '@jack/contracts';
import type {
  AssignableCourierDto,
  AssignmentIntent,
  CourierDto,
  CreateCourierInput,
  UpdateCourierInput,
} from '@jack/contracts';
import type { Courier } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';

/**
 * Who a branch may hand an order to.
 *
 * Most courier rows are reference data: a name, a number and a vehicle, recorded
 * so an employee can say who physically took an order. That is still the default
 * and none of it has changed.
 *
 * Some of them are also drivers. An administrator may attach a login to a courier
 * row, at which point the same record gains a shift and can report its own
 * deliveries from the Driver App. It is deliberately the same row rather than a
 * second table: a delivery recorded before the account existed still names who
 * carried it, and a driver who hands their phone back becomes reference data
 * again without anything in the order history moving.
 *
 * Reads are branch-scoped by the controller before they arrive.
 */
@Injectable()
export class CouriersService {
  constructor(private readonly prisma: PrismaService) {}

  async listForBranch(branchId: string, activeOnly: boolean): Promise<CourierDto[]> {
    const rows = await this.prisma.courier.findMany({
      where: {
        branchId,
        deletedAt: null,
        ...(activeOnly ? { isActive: true } : {}),
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });

    // One `now` for the whole list, so two drivers with the same heartbeat are
    // never reported differently because the clock moved mid-map.
    const now = new Date();
    return rows.map((row) => toCourierDto(row, now));
  }

  /**
   * The dispatch picker: every courier at the branch, each with a verdict.
   *
   * The whole list is returned, not just the ones who can take it, and that is
   * the point. A dispatcher looking at an empty list learns nothing; one looking
   * at four drivers greyed out with "not on shift", "already carrying an order"
   * and "belongs to another branch" knows immediately whether to wait, to call
   * somebody, or to fix a record.
   *
   * The verdict comes from `resolveAssignment` - the same pure function the
   * assignment itself runs under the row lock - so the dashboard and the server
   * cannot disagree about who is eligible. What it cannot promise is that the
   * answer survives the click: a driver who is free when this list is drawn may
   * be busy a second later, and only the lock settles that.
   */
  async assignableForOrder(orderId: string): Promise<AssignableCourierDto[]> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        branchId: true,
        fulfillmentType: true,
        delivery: { select: { courierId: true } },
      },
    });
    if (order === null) throw new NotFoundException('Order not found');

    const couriers = await this.prisma.courier.findMany({
      where: { branchId: order.branchId, deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });

    const currentCourierId = order.delivery?.courierId ?? null;
    const intent: AssignmentIntent = currentCourierId === null ? 'assign' : 'reassign';

    // One query for the whole list rather than one per courier: a busy branch
    // has a dozen drivers and this is drawn every time the picker opens.
    const activeCounts = await this.prisma.delivery.groupBy({
      by: ['courierId'],
      where: {
        courierId: { in: couriers.map((courier) => courier.id) },
        order: { status: { in: [...DRIVER_HELD_STATUSES] } },
      },
      _count: { _all: true },
    });
    const activeByCourier = new Map(activeCounts.map((row) => [row.courierId, row._count._all]));

    const now = new Date();
    return couriers.map((courier) => {
      const verdict = resolveAssignment({
        order: {
          status: order.status,
          branchId: order.branchId,
          fulfillmentType: order.fulfillmentType,
          currentCourierId,
        },
        courier: {
          id: courier.id,
          branchId: courier.branchId,
          isActive: courier.isActive,
          hasLogin: courier.userId !== null,
          availability: courier.availability,
        },
        intent,
      });

      return {
        ...toCourierDto(courier, now),
        canAssign: verdict.allowed,
        reason: verdict.allowed ? null : verdict.message,
        reasonCode: verdict.allowed ? null : verdict.code,
        activeOrders: activeByCourier.get(courier.id) ?? 0,
      };
    });
  }

  async findOne(id: string): Promise<CourierDto> {
    const courier = await this.prisma.courier.findFirst({ where: { id, deletedAt: null } });
    if (courier === null) throw new NotFoundException('Courier not found');
    return toCourierDto(courier);
  }

  async create(input: CreateCourierInput): Promise<CourierDto> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: input.branchId, deletedAt: null },
      select: { id: true },
    });
    if (branch === null) throw new NotFoundException('Branch not found');

    try {
      const courier = await this.prisma.courier.create({
        data: {
          branchId: input.branchId,
          name: input.name,
          phone: input.phone,
          provider: input.provider,
          vehicleType: input.vehicleType,
          plateNumber: input.plateNumber ?? null,
          isActive: input.isActive,
        },
      });
      return toCourierDto(courier);
    } catch (error) {
      throw asDuplicatePhone(error);
    }
  }

  async update(id: string, input: UpdateCourierInput): Promise<CourierDto> {
    await this.findOne(id);

    try {
      const courier = await this.prisma.courier.update({
        where: { id },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.provider === undefined ? {} : { provider: input.provider }),
          ...(input.vehicleType === undefined ? {} : { vehicleType: input.vehicleType }),
          ...(input.plateNumber === undefined ? {} : { plateNumber: input.plateNumber }),
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
        },
      });
      return toCourierDto(courier);
    } catch (error) {
      throw asDuplicatePhone(error);
    }
  }

  /**
   * Retiring a courier is a soft delete and nothing more.
   *
   * Past deliveries point at this row, and the person who carried an order last
   * month still carried it. Removing the record would leave those deliveries
   * with a null courier and no way to answer who took it.
   */
  async softDelete(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.courier.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  /**
   * Granting or withdrawing a courier's login.
   *
   * Deliberately its own endpoint rather than a field on `update`, because it is
   * a different kind of decision: correcting a plate number is bookkeeping, and
   * handing someone an account that can read customer addresses and mark money
   * collected is not.
   *
   * Enabling creates no secret. The driver signs in with the phone already on
   * this record, through the same OTP flow customers use, so there is no
   * password here to leak, reset or transcribe over the phone. If a `User`
   * already exists on that number it is adopted rather than duplicated - a
   * courier whose personal number is also their shopping account keeps one
   * identity - but only if that account is not already something else.
   *
   * Disabling revokes the sessions as well as the link. Removing the account
   * without ending its sessions would leave a phone in the field holding a token
   * the guard still honours until it expires.
   */
  async setLoginEnabled(id: string, enabled: boolean): Promise<CourierDto> {
    const courier = await this.prisma.courier.findFirst({ where: { id, deletedAt: null } });
    if (courier === null) throw new NotFoundException('Courier not found');

    if (!enabled) {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (courier.userId !== null) {
          await tx.session.updateMany({
            where: { userId: courier.userId, revokedAt: null },
            data: { revokedAt: new Date(), revokedReason: 'driver_login_disabled' },
          });
        }
        return tx.courier.update({
          where: { id },
          data: { userId: null, availability: 'offline', availabilityChangedAt: new Date() },
        });
      });
      return toCourierDto(updated);
    }

    if (courier.userId !== null) return toCourierDto(courier);

    if (!courier.isActive) {
      throw AppException.conflict(
        ERROR_CODES.DRIVER_UNAVAILABLE,
        'Reactivate this courier before giving them a login.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { phone: courier.phone } });

      if (existing !== null && existing.role !== 'customer' && existing.role !== 'driver') {
        throw AppException.conflict(
          ERROR_CODES.PHONE_ALREADY_REGISTERED,
          'That number already belongs to a staff account.',
        );
      }

      const user =
        existing === null
          ? await tx.user.create({
              data: {
                role: 'driver',
                fullName: courier.name,
                phone: courier.phone,
                // Null on purpose, and it is the whole security story of this
                // endpoint: a driver account has no password to guess, and
                // `staffLogin` refuses any user whose `passwordHash` is null.
                passwordHash: null,
                // Not verified here. The first OTP the driver completes is what
                // proves they hold the number; stamping it now would be the
                // administrator vouching for a phone they do not have.
                status: 'active',
              },
            })
          : await tx.user.update({
              where: { id: existing.id },
              data: { role: 'driver', ...(existing.fullName ? {} : { fullName: courier.name }) },
            });

      return tx.courier.update({
        where: { id },
        data: {
          userId: user.id,
          // A new driver starts off shift. Joining the dispatch pool before they
          // have opened the app would have orders assigned to a phone in a drawer.
          availability: 'offline',
          availabilityChangedAt: new Date(),
        },
      });
    });

    return toCourierDto(updated);
  }
}

/**
 * A branch may not have two couriers on the same number.
 *
 * `@@unique([branchId, phone])` is what enforces it; this only translates the
 * database's complaint into something the Admin Dashboard can put next to the
 * field the user typed.
 */
function asDuplicatePhone(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return new ConflictException('A courier with this phone number already exists at this branch');
  }
  return error;
}

export function toCourierDto(courier: Courier, now: Date = new Date()): CourierDto {
  const hasLogin = courier.userId !== null;

  return {
    id: courier.id,
    branchId: courier.branchId,
    name: courier.name,
    phone: courier.phone,
    provider: courier.provider,
    vehicleType: courier.vehicleType,
    plateNumber: courier.plateNumber,
    isActive: courier.isActive,
    hasLogin,
    // Null rather than 'offline' for a courier with no app. The two are not the
    // same thing: one is a driver who is off shift, the other has no shift to be
    // on, and a dispatch screen that showed both as "offline" would be inviting
    // an employee to wait for someone who is never coming online.
    availability: hasLogin ? courier.availability : null,
    isStale: hasLogin && isStale({ lastActiveAt: courier.lastActiveAt, now }),
  };
}
