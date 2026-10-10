import { Body, Controller, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { SupportChannelsDto } from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { CurrentUser, Public, Roles } from '../auth/decorators';
import { zodBody } from '../common/validation/zod.pipe';
import { SettingsService } from './settings.service';
import type { RequestUser } from '../auth/auth.types';

/** JSON of any shape; the service validates the keys whose shape matters. */
const updateSettingSchema = z.object({
  value: z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.unknown()),
    z.record(z.unknown()),
  ]),
});

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /**
   * The values the apps need before anyone signs in: the VAT rate they display,
   * the support number, which payment methods to offer.
   */
  @Public()
  @Get()
  publicSettings(): Promise<Record<string, unknown>> {
    return this.settings.publicSettings();
  }

  /**
   * الدعم والمساعدة, normalised.
   *
   * A separate route rather than four more keys for the apps to pick out of
   * `GET /settings`, because the raw rows are not what a support screen needs:
   * the WhatsApp row holds a phone number and the screen needs a `wa.me` URL,
   * and a number assembled into a link by two different apps is a link that is
   * wrong in one of them. The transformation happens once, here, in code that
   * answers null rather than guessing.
   *
   * Public, like the rows it reads. This is how a driver reaches the company
   * they work for; needing a valid session to find the number would be worst
   * exactly when the session is the problem.
   */
  @Public()
  @Get('support')
  support(): Promise<SupportChannelsDto> {
    return this.settings.supportChannels();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Get('manage')
  all(): Promise<
    Array<{ key: string; value: unknown; description: string | null; isPublic: boolean }>
  > {
    return this.settings.all();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Put('manage/:key')
  @HttpCode(HttpStatus.NO_CONTENT)
  async update(
    @CurrentUser() user: RequestUser,
    @Param('key') key: string,
    @Body(zodBody(updateSettingSchema)) body: { value: unknown },
  ): Promise<void> {
    await this.settings.update(key, body.value as Prisma.InputJsonValue, user.id);
  }
}
