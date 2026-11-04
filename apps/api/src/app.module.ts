import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { AppConfig, AppConfigModule } from './config/config.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { RequestIdMiddleware } from './common/http/request-id.middleware';
import { AddressesModule } from './addresses/addresses.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { CartModule } from './cart/cart.module';
import { CatalogModule } from './catalog/catalog.module';
import { DriverModule } from './driver/driver.module';
import { FinanceModule } from './finance/finance.module';
import { HealthModule } from './health/health.module';
import { IdempotencyModule } from './common/idempotency/idempotency.module';
import { InventoryModule } from './inventory/inventory.module';
import { LegalModule } from './legal/legal.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrdersModule } from './orders/orders.module';
import { PaymentsModule } from './payments/payments.module';
import { PromotionsModule } from './promotions/promotions.module';
import { RealtimeModule } from './realtime/realtime.module';
import { SettingsModule } from './settings/settings.module';
import { TrackingModule } from './tracking/tracking.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    RedisModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        throttlers: [
          {
            ttl: config.get('RATE_LIMIT_TTL_SECONDS') * 1000,
            limit: config.get('RATE_LIMIT_LIMIT'),
          },
        ],
      }),
    }),
    SettingsModule,
    IdempotencyModule,
    AuthModule,
    // Global, and listed before the feature modules that publish through it.
    RealtimeModule,
    UsersModule,
    AddressesModule,
    CatalogModule,
    InventoryModule,
    PromotionsModule,
    CartModule,
    NotificationsModule,
    OrdersModule,
    // Already pulled in by OrdersModule, which announces the window opening and
    // closing. Named here as well because it owns routes of its own.
    TrackingModule,
    // Before DriverModule, which imports it to serve a driver their own
    // earnings from the same service the branch's report is built on.
    FinanceModule,
    DriverModule,
    PaymentsModule,
    HealthModule,
    // Public HTML, mounted outside the /api/v1 prefix. Listed last because
    // nothing else depends on it and it depends on nothing.
    LegalModule,
  ],
  // Guard order matters: throttle before doing database work, authenticate
  // before checking roles. Routes are locked by default; @Public opts out.
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Express 5 / path-to-regexp 8 require a named wildcard; bare '*' is legacy.
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}
