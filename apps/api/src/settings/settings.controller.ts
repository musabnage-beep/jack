import { Body, Controller, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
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
