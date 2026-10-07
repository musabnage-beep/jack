import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type NotificationDto,
  type NotificationPayload,
  type RegisterDeviceInput,
} from '@jack/contracts';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../common/prisma/prisma.service';
import { PUSH_PROVIDER } from './providers/push-provider';
import type { PushProvider } from './providers/push-provider';

/** Prisma's code for "a unique constraint refused this row". */
const UNIQUE_VIOLATION = 'P2002';

/**
 * Notifications: the record of what a user was told, and the attempt to tell them.
 *
 * The record comes first and the push second, deliberately. The row in
 * `notifications` is the durable fact; the push is a best-effort nudge towards
 * it. A provider outage therefore costs a buzz, never the notification itself,
 * and the app's own list is still correct when the driver opens it.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  /* --------------------------------- devices -------------------------------- */

  /**
   * Files a handset against the signed-in user.
   *
   * The upsert is on the token, not on the pair, and that matters: a shared
   * shop-floor tablet that a second driver signs into must stop receiving the
   * first driver's orders. Re-registering moves the token to its new owner
   * rather than adding a second row, so exactly one person is ever notified.
   */
  async registerDevice(userId: string, input: RegisterDeviceInput): Promise<void> {
    const now = new Date();
    await this.prisma.deviceToken.upsert({
      where: { token: input.token },
      create: {
        userId,
        token: input.token,
        platform: input.platform,
        locale: input.locale,
        lastSeenAt: now,
      },
      update: {
        userId,
        platform: input.platform,
        locale: input.locale,
        lastSeenAt: now,
      },
    });
  }

  /**
   * Drops a handset, on sign-out.
   *
   * Scoped to the caller's own tokens. Without that, knowing a token string -
   * which every push payload effectively broadcasts to the handset that holds it
   * - would be enough to silence somebody else's phone.
   */
  async unregisterDevice(userId: string, token: string): Promise<void> {
    await this.prisma.deviceToken.deleteMany({ where: { userId, token } });
  }

  /* ------------------------------ notifications ----------------------------- */

  /** A user's own notification list, newest first. */
  async listForUser(userId: string, limit = 50): Promise<NotificationDto[]> {
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toNotificationDto);
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    // updateMany, not update: a notification belonging to somebody else simply
    // matches nothing, which is the right answer and leaks no ids.
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /**
   * Records a notification and pushes it, exactly once per `dedupeKey`.
   *
   * The duplicate-notification rule is enforced by the unique index, not by a
   * check-then-insert: two API instances handling the same retried assignment
   * would both pass a check and both send. Here they both attempt the insert,
   * Postgres refuses one of them, and that instance reads its own P2002 as
   * "somebody already told them" and sends nothing.
   *
   * Returns whether this call was the one that notified.
   *
   * **Must be called after the transaction that caused it has committed.**
   * Sending from inside would ring a driver's phone about an assignment that a
   * later statement then rolled back.
   */
  async notify(userId: string, payload: NotificationPayload): Promise<boolean> {
    let notificationId: string;

    try {
      const created = await this.prisma.notification.create({
        data: {
          userId,
          type: payload.type,
          titleAr: payload.titleAr,
          bodyAr: payload.bodyAr,
          data: payload.data,
          dedupeKey: payload.dedupeKey,
        },
        select: { id: true },
      });
      notificationId = created.id;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }

    await this.deliver(userId, notificationId, payload);
    return true;
  }

  /**
   * Sends to every handset the user has registered, and prunes the dead ones.
   *
   * Nothing here throws. The notification is already stored, so a failure to
   * reach a phone is a logged disappointment rather than an error the caller
   * could act on - and the caller is a committed transaction that cannot be
   * undone anyway.
   */
  private async deliver(
    userId: string,
    notificationId: string,
    payload: NotificationPayload,
  ): Promise<void> {
    try {
      const devices = await this.prisma.deviceToken.findMany({
        where: { userId },
        select: { token: true },
      });
      if (devices.length === 0) return;

      const result = await this.push.send(
        devices.map((device) => device.token),
        payload,
      );

      if (result.staleTokens.length > 0) {
        await this.prisma.deviceToken.deleteMany({
          where: { token: { in: result.staleTokens } },
        });
      }

      if (result.delivered > 0) {
        await this.prisma.notification.update({
          where: { id: notificationId },
          data: { sentAt: new Date() },
        });
      }
    } catch (error) {
      this.logger.error(`Failed to deliver notification ${notificationId}`, error);
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION;
}

function toNotificationDto(row: {
  id: string;
  type: string;
  titleAr: string;
  bodyAr: string;
  data: Prisma.JsonValue | null;
  readAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
}): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    titleAr: row.titleAr,
    bodyAr: row.bodyAr,
    data: isStringMap(row.data) ? row.data : null,
    readAt: row.readAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** `data` is a Json column, so what comes back is only conventionally flat. */
function isStringMap(value: Prisma.JsonValue | null): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === 'string');
}
