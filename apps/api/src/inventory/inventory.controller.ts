import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  adjustStockSchema,
  inventoryQuerySchema,
  lowStockQuerySchema,
  type AdjustStockInput,
  type InventoryMovementRecord,
  type InventoryQuery,
  type LowStockItem,
  type LowStockQuery,
  type Paginated,
} from '@jack/contracts';

import { assertBranchAccess, resolveBranchId, resolveReportBranchId } from '../auth/branch-scope';
import { CurrentUser, Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import { InventoryService } from './inventory.service';
import type { RequestUser } from '../auth/auth.types';

/** Stock is staff-only in every direction: customers never see or move it. */
@ApiBearerAuth()
@ApiTags('inventory')
@Roles('admin', 'employee', 'branch_manager')
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Post('adjust')
  @HttpCode(HttpStatus.CREATED)
  adjust(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(adjustStockSchema)) body: AdjustStockInput,
  ): Promise<InventoryMovementRecord> {
    assertBranchAccess(user, body.branchId);
    return this.inventory.adjust(body, user.id);
  }

  /**
   * The audit trail. Branch staff see their own branch and nothing else, even if
   * the query names another one; an admin may filter by branch or read across
   * all of them.
   */
  @Get('movements')
  movements(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(inventoryQuerySchema)) query: InventoryQuery,
  ): Promise<Paginated<InventoryMovementRecord>> {
    const branchId = resolveReportBranchId(user, query.branchId);

    return this.inventory.listMovements({
      ...query,
      ...(branchId === null ? {} : { branchId }),
    });
  }

  /**
   * Low stock is always about one branch, so an admin has to name it: an
   * aggregate across branches would not tell anyone what to restock where.
   */
  @Get('low-stock')
  lowStock(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(lowStockQuerySchema)) query: LowStockQuery,
  ): Promise<Paginated<LowStockItem>> {
    return this.inventory.lowStock({ ...query, branchId: resolveBranchId(user, query.branchId) });
  }
}
