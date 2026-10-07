import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  registerDeviceSchema,
  unregisterDeviceSchema,
  type NotificationDto,
  type RegisterDeviceInput,
  type UnregisterDeviceInput,
} from '@jack/contracts';

import { CurrentUser } from '../auth/decorators';
import { NotificationsService } from './notifications.service';
import { zodBody } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * Push registration and a user's own notification list.
 *
 * Open to every signed-in role rather than pinned to `driver`, because a handset
 * is a handset: a branch manager who wants to hear about a failed delivery
 * registers through the same route. No `@Roles` decorator therefore appears -
 * `JwtAuthGuard` is enough, and every method is scoped by `@CurrentUser()`.
 *
 * Nothing here accepts a user id. A device is filed against the session that
 * registered it, and a notification is only ever read by the person it was
 * addressed to.
 */
@ApiBearerAuth()
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<NotificationDto[]> {
    return this.notifications.listForUser(user.id);
  }

  @Post(':notificationId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  markRead(
    @CurrentUser() user: RequestUser,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ): Promise<void> {
    return this.notifications.markRead(user.id, notificationId);
  }

  /**
   * Called on every cold start, not just on first launch. FCM rotates tokens on
   * its own schedule, and an app that registered once would go quiet without
   * ever finding out.
   */
  @Post('devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  registerDevice(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(registerDeviceSchema)) body: RegisterDeviceInput,
  ): Promise<void> {
    return this.notifications.registerDevice(user.id, body);
  }

  /** Called on sign-out, so the next person to hold the phone is not notified. */
  @Delete('devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  unregisterDevice(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(unregisterDeviceSchema)) body: UnregisterDeviceInput,
  ): Promise<void> {
    return this.notifications.unregisterDevice(user.id, body.token);
  }
}
