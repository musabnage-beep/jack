import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ERROR_CODES,
  cancelOrderSchema,
  checkoutSchema,
  orderQuerySchema,
  type CancelOrderInput,
  type CheckoutInput,
  type OrderDto,
  type OrderQuery,
  type Paginated,
} from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { CurrentUser, Roles } from '../auth/decorators';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { CheckoutService } from './checkout.service';
import { OrdersService } from './orders.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

const CHECKOUT_ENDPOINT = 'POST /orders/checkout';

/** The customer's own orders. Every route is scoped to the caller's token id. */
@ApiBearerAuth()
@ApiTags('orders')
@Roles('customer')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly checkout: CheckoutService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * Places the order.
   *
   * An `Idempotency-Key` header is required, not optional: a customer who taps
   * twice, or whose phone silently retries a request that actually succeeded,
   * must end up with one order. Making the header optional would leave that
   * protection to the least reliable participant.
   */
  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  async placeOrder(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(checkoutSchema)) body: CheckoutInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<OrderDto> {
    const key = idempotencyKey?.trim();
    if (!key) {
      throw AppException.badRequest(
        ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED,
        'An Idempotency-Key header is required to place an order.',
      );
    }

    const claim = await this.idempotency.claim<OrderDto>({
      key,
      userId: user.id,
      endpoint: CHECKOUT_ENDPOINT,
      body,
    });

    if (claim.replayed) return claim.body;

    try {
      const order = await this.checkout.checkout(user.id, body);
      await this.idempotency.complete(claim.claimId, HttpStatus.CREATED, order);
      return order;
    } catch (error) {
      // A failed attempt must not hold the key, or the customer would be locked
      // out of retrying by their own unsuccessful order.
      await this.idempotency.release(claim.claimId);
      throw error;
    }
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(orderQuerySchema)) query: OrderQuery,
  ): Promise<Paginated<OrderDto>> {
    return this.orders.listForCustomer(user.id, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrderDto> {
    return this.orders.findOneForCustomer(user.id, id);
  }

  /** The customer's own cancellation, bound by both a status gate and a clock. */
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(cancelOrderSchema)) body: CancelOrderInput,
  ): Promise<OrderDto> {
    return this.orders.cancelAsCustomer(user.id, id, body.reason ?? null);
  }
}
