import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  collectionQuerySchema,
  createSettlementSchema,
  financeReportQuerySchema,
  settlementQuerySchema,
  voidCollectionSchema,
  type BranchFinanceReportDto,
  type CashSettlementDto,
  type CodCollectionDto,
  type CollectionQuery,
  type CreateSettlementInput,
  type FinanceReportQuery,
  type Paginated,
  type SettlementQuery,
  type VoidCollectionInput,
} from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { FinanceService } from './finance.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * The branch's side of the money.
 *
 * Every route here is branch-scoped by `resolveBranchId` inside the service,
 * not by a filter the client sends. A `branchId` in a query is read, but an
 * employee naming somebody else's branch is a 403 rather than a wider result
 * set - and an admin, who has no branch of their own, must name one.
 *
 * Drivers are refused outright by `@Roles`. Their view of the same records
 * lives on the Driver App's own controller, scoped to the session's courier
 * record, because a driver asking "whose collections?" must have no way to
 * phrase anything but "mine".
 *
 * There is no route that edits or deletes a collection. A settlement is the
 * only write, it is additive, and it is the only thing that moves a collection
 * out of `collected`. Financial history is append-only here by omission: the
 * endpoints that would let somebody tidy it up do not exist.
 */
@ApiBearerAuth()
@ApiTags('finance')
@Roles('employee', 'branch_manager', 'admin')
@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  /**
   * Cash, order by order. The screen an employee opens to find the one row
   * where `collectedAmount` does not match `expectedAmount`.
   */
  @Get('collections')
  listCollections(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(collectionQuerySchema)) query: CollectionQuery,
  ): Promise<Paginated<CodCollectionDto>> {
    return this.finance.listCollections(user, query);
  }

  /**
   * Write off one order's cash.
   *
   * `branch_manager` and above, unlike settlement. A settlement says money
   * arrived and is checkable against a till; this says a recorded debt is not
   * coming, which is the one write in this module that makes a figure smaller.
   *
   * A `POST` to a named sub-resource rather than a `PATCH` on the collection,
   * because there is no field here a client may set - only this one thing it
   * may ask for, with a reason attached.
   */
  @Roles('branch_manager', 'admin')
  @Post('collections/:id/void')
  voidCollection(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(voidCollectionSchema)) body: VoidCollectionInput,
  ): Promise<CodCollectionDto> {
    return this.finance.voidCollection(user, id, body.reason);
  }

  @Get('settlements')
  listSettlements(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(settlementQuerySchema)) query: SettlementQuery,
  ): Promise<Paginated<CashSettlementDto>> {
    return this.finance.listSettlements(user, query);
  }

  /**
   * Count a driver's cash in.
   *
   * Open to `employee` because this is a till job and the person at the till is
   * who does it. What keeps it honest is not the role but the shape: the body
   * names a driver and cannot name an amount, so the whole of that driver's
   * outstanding cash is settled or none of it is.
   */
  @Post('settlements')
  settle(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(createSettlementSchema)) body: CreateSettlementInput,
  ): Promise<CashSettlementDto> {
    return this.finance.settle(user, body);
  }

  /**
   * Declared after `GET settlements` so the literal segment cannot be shadowed
   * by this param route.
   */
  @Get('settlements/:id')
  findSettlement(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CashSettlementDto> {
    return this.finance.findSettlementForStaff(user, id);
  }

  /**
   * The day's figures, per driver and in total.
   *
   * Defaults to the current Riyadh month. An unbounded report would grow until
   * it timed out, and the number anybody is looking at is this month's.
   */
  @Get('report')
  report(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(financeReportQuerySchema)) query: FinanceReportQuery,
  ): Promise<BranchFinanceReportDto> {
    return this.finance.branchReport(user, query);
  }
}
