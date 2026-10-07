import { Global, Module } from '@nestjs/common';

import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

/**
 * Global because the VAT rate is needed anywhere money is computed - cart,
 * checkout, refunds - and threading it through every module import would add
 * noise without adding safety.
 */
@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
