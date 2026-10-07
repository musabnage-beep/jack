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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ERROR_CODES,
  createPaymentIntentSchema,
  type CreatePaymentIntentInput,
  type PaymentDto,
  type PaymentIntentDto,
} from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { CurrentUser, Roles } from '../auth/decorators';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { PaymentsService } from './payments.service';
import { zodBody } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

const INTENT_ENDPOINT = 'POST /orders/:id/payments';

/** Paying for one's own order. Scoped by token id, never by a parameter. */
@ApiBearerAuth()
@ApiTags('payments')
@Roles('customer')
@Controller('orders/:orderId/payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * Starts a payment for an order.
   *
   * The `Idempotency-Key` header is required for the same reason it is at
   * checkout: a customer who taps twice, or a phone that silently retries, must
   * not end up with two charges against one basket.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createIntent(
    @CurrentUser() user: RequestUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(zodBody(createPaymentIntentSchema)) body: CreatePaymentIntentInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PaymentIntentDto> {
    const key = idempotencyKey?.trim();
    if (!key) {
      throw AppException.badRequest(
        ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED,
        'An Idempotency-Key header is required to start a payment.',
      );
    }

    const claim = await this.idempotency.claim<PaymentIntentDto>({
      key,
      userId: user.id,
      // Scoped per order, so one key cannot be reused across two orders.
      endpoint: `${INTENT_ENDPOINT}:${orderId}`,
      body,
    });

    if (claim.replayed) return claim.body;

    try {
      const intent = await this.payments.createIntent(user.id, orderId, body);
      await this.idempotency.complete(claim.claimId, HttpStatus.CREATED, intent);
      return intent;
    } catch (error) {
      // A failed attempt must not hold the key, or a customer whose card was
      // declined could not try again.
      await this.idempotency.release(claim.claimId);
      throw error;
    }
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<PaymentDto[]> {
    return this.payments.listForOrder(user.id, orderId);
  }
}
