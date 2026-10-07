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
  addCartItemSchema,
  branchScopeQuerySchema,
  quoteOrderSchema,
  updateCartItemSchema,
  type AddCartItemInput,
  type BranchScopeQuery,
  type CartDto,
  type QuoteDto,
  type QuoteOrderInput,
  type UpdateCartItemInput,
} from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import { CartService } from './cart.service';
import { PricingService } from './pricing.service';
import type { RequestUser } from '../auth/auth.types';

/**
 * Carts belong to customers only. Staff have no cart: an employee placing an
 * order on someone's behalf is a different feature with a different audit trail.
 * The cart is keyed by branch, so a customer switching branches gets the cart
 * they left there rather than a silently re-priced one.
 */
@ApiBearerAuth()
@ApiTags('cart')
@Roles('customer')
@Controller('cart')
export class CartController {
  constructor(
    private readonly cart: CartService,
    private readonly pricing: PricingService,
  ) {}

  @Get()
  get(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
  ): Promise<CartDto> {
    return this.cart.get(user.id, query.branchId);
  }

  @Post('items')
  addItem(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
    @Body(zodBody(addCartItemSchema)) body: AddCartItemInput,
  ): Promise<CartDto> {
    return this.cart.addItem(user.id, query.branchId, body);
  }

  /** Sets an exact quantity. Sending zero removes the line. */
  @Patch('items/:productId')
  setQuantity(
    @CurrentUser() user: RequestUser,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
    @Body(zodBody(updateCartItemSchema)) body: UpdateCartItemInput,
  ): Promise<CartDto> {
    return this.cart.setQuantity(user.id, query.branchId, productId, body.quantity);
  }

  @Delete('items/:productId')
  removeItem(
    @CurrentUser() user: RequestUser,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
  ): Promise<CartDto> {
    return this.cart.removeItem(user.id, query.branchId, productId);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
  ): Promise<void> {
    await this.cart.clear(user.id, query.branchId);
  }

  /**
   * The full price preview: discount, delivery, VAT, total, and every reason
   * checkout would be refused. A POST because the coupon code and the chosen
   * address are inputs, not a resource identifier.
   */
  @Post('quote')
  @HttpCode(HttpStatus.OK)
  quote(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(quoteOrderSchema)) body: QuoteOrderInput,
  ): Promise<QuoteDto> {
    return this.pricing.quote(user.id, body);
  }
}
