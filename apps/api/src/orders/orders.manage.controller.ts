import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  assignDriverSchema,
  orderActionSchema,
  orderQuerySchema,
  orderStatsQuerySchema,
  reassignDriverSchema,
  type AssignDriverInput,
  type AssignableCourierDto,
  type OrderAction,
  type OrderActionInput,
  type OrderDto,
  type OrderQuery,
  type OrderStatsDto,
  type OrderStatsQuery,
  type OrderStatusEventDto,
  type Paginated,
  type ReassignDriverInput,
} from '@jack/contracts';

import { CouriersService } from './couriers.service';
import { CurrentUser, Roles } from '../auth/decorators';
import { OrdersService } from './orders.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * The Employee Dashboard's order queue.
 *
 * Branch staff - employees and branch managers - see and act on their own branch
 * only; admins are unrestricted. The two staff roles are equal here: a branch
 * manager's extra authority is over the branch's own configuration, not over the
 * orders, and `OrdersService` scopes both through the same `branchFilterFor`.
 *
 * `DriverController` is the counterpart, but it is not a mirror of this one and
 * the difference is the design. This controller is scoped by *branch* and can
 * move an order through every step, including the ones only the store can
 * decide - accepting it, cancelling it, choosing who carries it. The driver's
 * controller is scoped to the individual orders assigned to them and can report
 * four things, all of which are facts about a bag they are holding.
 *
 * Both go through the same `OrdersService`, so staff keep the four delivery
 * steps too. A driver's phone goes flat, and the branch still has to be able to
 * close the order.
 */
@ApiBearerAuth()
@ApiTags('orders-manage')
@Roles('employee', 'branch_manager', 'admin')
@Controller('orders/manage')
export class OrdersManageController {
  constructor(
    private readonly orders: OrdersService,
    private readonly couriers: CouriersService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(orderQuerySchema)) query: OrderQuery,
  ): Promise<Paginated<OrderDto>> {
    return this.orders.listForStaff(user, query);
  }

  /**
   * Declared above `:id` on purpose: Nest matches in registration order, so the
   * param route would otherwise swallow `stats` and fail it as an invalid uuid.
   */
  @Get('stats')
  stats(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(orderStatsQuerySchema)) query: OrderStatsQuery,
  ): Promise<OrderStatsDto> {
    return this.orders.statsForStaff(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrderDto> {
    return this.orders.findOneForStaff(user, id);
  }

  @Get(':id/history')
  history(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrderStatusEventDto[]> {
    return this.orders.statusHistory(user, id);
  }

  /** What the dashboard should offer next, resolved by the shared state machine. */
  @Get(':id/actions')
  actions(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrderAction[]> {
    return this.orders.allowedActions(user, id);
  }

  /**
   * The one endpoint that changes an order's status. The client names an action,
   * never a target status, so an out-of-date dashboard cannot invent a state.
   */
  @Post(':id/actions')
  @HttpCode(HttpStatus.OK)
  act(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(orderActionSchema)) body: OrderActionInput,
  ): Promise<OrderDto> {
    return this.orders.act(user, id, body);
  }

  /* -------------------------------- dispatch -------------------------------- */

  /**
   * Every courier at the branch, each carrying the reason it may or may not take
   * this order. The picker greys out the rest rather than hiding them.
   */
  @Get(':id/assignable-couriers')
  async assignableCouriers(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AssignableCourierDto[]> {
    // Read through the order first, so a dispatcher cannot enumerate another
    // branch's drivers by naming one of that branch's order ids.
    await this.orders.findOneForStaff(user, id);
    return this.couriers.assignableForOrder(id);
  }

  /**
   * Hand the order to a driver.
   *
   * Separate from `reassign` rather than one endpoint with an optional reason,
   * because the two are different decisions and only one of them owes anybody an
   * explanation. Racing this endpoint is safe and deliberate: the transition is
   * legal only out of `delivery_requested`, so the second dispatcher to reach
   * the row lock is refused rather than quietly overwriting the first.
   */
  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  assign(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(assignDriverSchema)) body: AssignDriverInput,
  ): Promise<OrderDto> {
    return this.orders.assignDriver(user, id, 'assign', body);
  }

  /** Take the order off one driver and give it to another, with a reason. */
  @Post(':id/reassign')
  @HttpCode(HttpStatus.OK)
  reassign(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(reassignDriverSchema)) body: ReassignDriverInput,
  ): Promise<OrderDto> {
    return this.orders.assignDriver(user, id, 'reassign', body);
  }
}
