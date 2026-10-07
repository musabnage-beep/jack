import { Injectable } from '@nestjs/common';
import { ERROR_CODES, resolveShiftChange } from '@jack/contracts';
import type { DriverProfileDto, DriverShiftInput } from '@jack/contracts';
import type { Courier } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import type { RequestDriver } from '../auth/auth.types';

/**
 * A driver's own identity and shift.
 *
 * The only rule this file exists to enforce is that the server owns a driver's
 * availability. The app sends an intent - go on shift, go off shift - and gets
 * back whatever state the server decided; it never sends a state, and there is
 * no endpoint here that would accept one.
 *
 * That is not pedantry about API shape. The phone is the least trustworthy
 * report of a driver's real situation: it loses signal in a basement, Android
 * kills it to reclaim memory, a request times out once on a bad connection.
 * None of those mean the driver went home, and none of them are allowed to say
 * so. Only two things end a shift - the driver asking, and an administrator
 * withdrawing the account - and both of them come through the server.
 */
@Injectable()
export class DriverService {
  constructor(private readonly prisma: PrismaService) {}

  async profile(driver: RequestDriver): Promise<DriverProfileDto> {
    return toDriverProfile(await this.load(driver.id));
  }

  /**
   * Starting or ending a shift.
   *
   * The verdict comes from `resolveShiftChange` in the contracts package, so the
   * rule is unit-tested on its own and the app can reason about the same one.
   * The notable case is going off shift while carrying an order: refused, because
   * a driver holding a customer's groceries has not finished, and the way out is
   * to deliver it or report what went wrong.
   */
  async changeShift(driver: RequestDriver, input: DriverShiftInput): Promise<DriverProfileDto> {
    const current = await this.load(driver.id);

    const verdict = resolveShiftChange({ current: current.availability, action: input.action });
    if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);

    const now = new Date();

    const updated = await this.prisma.courier.update({
      where: { id: driver.id },
      include: PROFILE_INCLUDE,
      data: {
        availability: verdict.to,
        // Only stamped when the state actually moved. `go_online` while already
        // busy is a no-op, and rewriting the timestamp would reset the "online
        // since" the driver is reading off their own home screen.
        ...(verdict.to === current.availability ? {} : { availabilityChangedAt: now }),
        lastActiveAt: now,
      },
    });

    return toDriverProfile(updated);
  }

  /**
   * "I am still here."
   *
   * Writes `lastActiveAt` and nothing else. It cannot change availability, and
   * that restraint is the point: a heartbeat is evidence for a dispatcher to
   * weigh, never a verdict the system acts on. Nothing in the API reads this
   * column to decide a driver's state, so a missed heartbeat - or ten - costs a
   * driver nothing but a "last seen" that has gone stale on somebody's screen.
   */
  async heartbeat(driver: RequestDriver): Promise<DriverProfileDto> {
    const updated = await this.prisma.courier.update({
      where: { id: driver.id },
      include: PROFILE_INCLUDE,
      data: { lastActiveAt: new Date() },
    });
    return toDriverProfile(updated);
  }

  /**
   * Re-reads the courier row rather than trusting the copy on the request.
   *
   * The guard's snapshot is a round trip old, which is long enough for an
   * employee to have assigned this driver an order. Deciding a shift change on
   * the stale value would let a driver go off shift in the moment between being
   * handed a delivery and hearing about it.
   */
  private async load(courierId: string): Promise<CourierWithBranch> {
    const courier = await this.prisma.courier.findFirst({
      where: { id: courierId, deletedAt: null },
      include: PROFILE_INCLUDE,
    });

    if (courier === null || !courier.isActive) {
      throw AppException.forbidden(
        'This driver account is not active. Contact your branch.',
        ERROR_CODES.DRIVER_PROFILE_REQUIRED,
      );
    }

    return courier;
  }
}

/**
 * The courier row plus the one field of its branch a driver is shown.
 *
 * Spelled out as a type rather than taken from Prisma's generated payload so
 * that widening the `include` does not silently widen what this mapper is
 * willing to copy out.
 */
export type CourierWithBranch = Courier & { branch: { nameAr: string } };

/** Every read of a driver's own profile. Keeps the `include` in one place. */
const PROFILE_INCLUDE = { branch: { select: { nameAr: true } } } as const;

export function toDriverProfile(courier: CourierWithBranch): DriverProfileDto {
  return {
    id: courier.id,
    branchId: courier.branchId,
    branchName: courier.branch.nameAr,
    name: courier.name,
    phone: courier.phone,
    vehicleType: courier.vehicleType,
    plateNumber: courier.plateNumber,
    isActive: courier.isActive,
    availability: courier.availability,
    availabilityChangedAt: courier.availabilityChangedAt?.toISOString() ?? null,
    lastActiveAt: courier.lastActiveAt?.toISOString() ?? null,
    createdAt: courier.createdAt.toISOString(),
    updatedAt: courier.updatedAt.toISOString(),
  };
}
