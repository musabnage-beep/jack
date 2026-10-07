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
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  branchScopeQuerySchema,
  createProductSchema,
  productQuerySchema,
  setBranchProductSchema,
  staffProductQuerySchema,
  updateProductSchema,
  type BranchScopeQuery,
  type CreateProductInput,
  type Paginated,
  type ProductDetail,
  type ProductListItem,
  type ProductQuery,
  type SetBranchProductInput,
  type StaffProductQuery,
  type UpdateProductInput,
} from '@jack/contracts';

import { assertBranchAccess, resolveBranchId } from '../auth/branch-scope';
import { CurrentUser, Public, Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import { ProductsService } from './products.service';
import type { RequestUser } from '../auth/auth.types';

@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  /**
   * Customer browse. `includeStock` is false, so the response says whether an
   * item is in stock but never how many are left - a live count is competitive
   * information and is not needed to make a purchase.
   */
  @Public()
  @Get()
  list(
    @Query(zodQuery(productQuerySchema)) query: ProductQuery,
  ): Promise<Paginated<ProductListItem>> {
    return this.products.list(query, false);
  }

  /**
   * The staff view of the same catalogue, with exact stock counts. The branch
   * is resolved from the caller, so an employee cannot read another branch's
   * shelves by passing a different id.
   */
  @ApiBearerAuth()
  @Roles('admin', 'employee', 'branch_manager')
  @Get('manage')
  listForStaff(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(staffProductQuerySchema)) query: StaffProductQuery,
  ): Promise<Paginated<ProductListItem>> {
    const branchId = resolveBranchId(user, query.branchId);
    return this.products.list({ ...query, branchId }, true);
  }

  @ApiBearerAuth()
  @Roles('admin', 'employee', 'branch_manager')
  @Get('manage/:id')
  findOneForStaff(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(zodQuery(staffProductQuerySchema.pick({ branchId: true })))
    query: { branchId?: string },
  ): Promise<ProductDetail> {
    const branchId = resolveBranchId(user, query.branchId);
    return this.products.findForBranch(id, branchId, true);
  }

  @Public()
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(zodQuery(branchScopeQuerySchema)) query: BranchScopeQuery,
  ): Promise<ProductDetail> {
    return this.products.findForBranch(id, query.branchId, false);
  }

  /* ------------------------------ management ------------------------------ */

  @ApiBearerAuth()
  @Roles('admin')
  @Post()
  create(@Body(zodBody(createProductSchema)) body: CreateProductInput): Promise<ProductDetail> {
    return this.products.create(body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateProductSchema)) body: UpdateProductInput,
  ): Promise<ProductDetail> {
    return this.products.update(id, body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.products.softDelete(id);
  }

  /**
   * Puts a product on a branch's shelf, or changes its price and availability
   * there. Idempotent, hence PUT. Stock is not settable here; it only moves
   * through the inventory ledger.
   */
  @ApiBearerAuth()
  @Roles('admin', 'employee', 'branch_manager')
  @Put('branch-listing')
  setBranchListing(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(setBranchProductSchema)) body: SetBranchProductInput,
  ): Promise<ProductDetail> {
    assertBranchAccess(user, body.branchId);
    return this.products.upsertBranchProduct(body);
  }
}
