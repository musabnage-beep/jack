import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createRefundSchema, type CreateRefundInput, type RefundDto } from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { PaymentsService } from './payments.service';
import { zodBody } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * Refunds are an admin decision.
 *
 * Employees move orders through the day; giving money back is a financial act,
 * so it is deliberately kept out of the branch dashboard and recorded against
 * the admin who asked for it.
 */
@ApiBearerAuth()
@ApiTags('payments')
@Roles('admin')
@Controller('orders/manage/:orderId/refunds')
export class PaymentsManageController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentUser() user: RequestUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(zodBody(createRefundSchema)) body: CreateRefundInput,
  ): Promise<RefundDto> {
    return this.payments.refund(user.id, orderId, body);
  }

  @Get()
  list(@Param('orderId', ParseUUIDPipe) orderId: string): Promise<RefundDto[]> {
    return this.payments.listRefunds(orderId);
  }
}
