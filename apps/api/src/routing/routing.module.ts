import { Module } from '@nestjs/common';

import { AppConfig } from '../config/config.module';
import { GoogleRouteProvider } from './providers/google.provider';
import { ROUTE_PROVIDER } from './route-provider';
import { RoutingService } from './routing.service';
import { UnconfiguredRouteProvider } from './providers/unconfigured.provider';

/**
 * Routes and arrival times.
 *
 * Which provider is in use is decided once, here, from the environment - the same
 * shape as `PaymentsModule`, and for the same reason: nothing downstream knows
 * whether it is talking to Google or to nothing at all, so the ETA rules are
 * testable without a billing account.
 */
@Module({
  providers: [
    RoutingService,
    GoogleRouteProvider,
    UnconfiguredRouteProvider,
    {
      provide: ROUTE_PROVIDER,
      inject: [AppConfig, GoogleRouteProvider, UnconfiguredRouteProvider],
      useFactory: (
        config: AppConfig,
        google: GoogleRouteProvider,
        unconfigured: UnconfiguredRouteProvider,
      ) => (config.get('ROUTE_PROVIDER') === 'google' ? google : unconfigured),
    },
  ],
  exports: [RoutingService],
})
export class RoutingModule {}
