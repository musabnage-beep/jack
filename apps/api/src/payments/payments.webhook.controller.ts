import { Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ERROR_CODES } from '@jack/contracts';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

import { AppException } from '../common/errors/app.exception';
import { Public } from '../auth/decorators';
import { PaymentsService } from './payments.service';
import type { WebhookOutcome } from './payments.service';

/**
 * Where the payment provider reports what actually happened.
 *
 * Public because the provider has no account here, but not unprotected: the
 * signature check inside the service is the authentication, and it runs before
 * anything is read or written. Throttling is skipped deliberately - a provider
 * catching up on a backlog would otherwise be rate-limited into retrying
 * forever, and rejecting its deliveries is worse than accepting a burst.
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller('payments/webhook')
export class PaymentsWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  handle(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-signature') signature?: string,
  ): Promise<WebhookOutcome> {
    // The signature covers the bytes that were sent. Re-serialising the parsed
    // body would produce a different string and fail a valid signature.
    const raw = request.rawBody?.toString('utf8');
    if (raw === undefined || raw.length === 0) {
      throw AppException.badRequest(
        ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
        'A webhook body is required.',
      );
    }

    return this.payments.handleWebhook(raw, signature);
  }
}
