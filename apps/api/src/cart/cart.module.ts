import { Module } from '@nestjs/common';

import { CartController } from './cart.controller';
import { CartService } from './cart.service';
import { PricingService } from './pricing.service';
import { PromotionsModule } from '../promotions/promotions.module';

/**
 * The cart and the money that comes out of it. `PricingService` is exported
 * because checkout must price the order with exactly the same code that quoted
 * it, not a second implementation that could drift.
 */
@Module({
  imports: [PromotionsModule],
  controllers: [CartController],
  providers: [CartService, PricingService],
  exports: [CartService, PricingService],
})
export class CartModule {}
