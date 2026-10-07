import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  couponQuerySchema,
  createCouponSchema,
  updateCouponSchema,
  type CouponDto,
  type CouponQuery,
  type CreateCouponInput,
  type Paginated,
  type UpdateCouponInput,
} from '@jack/contracts';

import { Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import { CouponsService } from './coupons.service';

/**
 * Coupon administration. Customers never read this list - discovering every
 * live code would defeat targeted promotions - they only offer a code at
 * checkout, where `POST /cart/quote` judges it against their basket.
 */
@ApiBearerAuth()
@ApiTags('coupons')
@Roles('admin')
@Controller('coupons')
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get()
  list(@Query(zodQuery(couponQuerySchema)) query: CouponQuery): Promise<Paginated<CouponDto>> {
    return this.coupons.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<CouponDto> {
    return this.coupons.findOne(id);
  }

  @Post()
  create(@Body(zodBody(createCouponSchema)) body: CreateCouponInput): Promise<CouponDto> {
    return this.coupons.create(body);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateCouponSchema)) body: UpdateCouponInput,
  ): Promise<CouponDto> {
    return this.coupons.update(id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.coupons.softDelete(id);
  }
}
