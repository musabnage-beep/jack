import { Module } from '@nestjs/common';

import { AppConfig } from '../config/config.module';
import { FcmPushProvider } from './providers/fcm.provider';
import { LogPushProvider } from './providers/log.provider';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './providers/push-provider';

/**
 * Telling people things.
 *
 * Which transport is in use is decided once, here, from the environment -
 * exactly as `PaymentsModule` decides between Moyasar and the mock. Nothing
 * downstream knows whether a push went to Firebase or to stdout, which is what
 * lets the assignment rules be tested without a Firebase project.
 *
 * Exported because `OrdersModule` notifies a driver the moment a dispatcher
 * assigns them an order. It is imported there and nowhere else.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    LogPushProvider,
    FcmPushProvider,
    {
      provide: PUSH_PROVIDER,
      inject: [AppConfig, LogPushProvider, FcmPushProvider],
      useFactory: (config: AppConfig, log: LogPushProvider, fcm: FcmPushProvider) =>
        config.get('PUSH_TRANSPORT') === 'fcm' ? fcm : log,
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
