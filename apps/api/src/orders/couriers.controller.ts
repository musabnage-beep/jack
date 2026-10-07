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
  courierQuerySchema,
  createCourierSchema,
  enableDriverLoginSchema,
  updateCourierSchema,
  type CourierDto,
  type CourierQuery,
  type CreateCourierInput,
  type EnableDriverLoginInput,
  type UpdateCourierInput,
} from '@jack/contracts';

import { resolveBranchId } from '../auth/branch-scope';
import { CouriersService } from './couriers.service';
import { CurrentUser, Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * Who a branch may hand an order to.
 *
 * A courier is reference data by default: naming one is how an employee records
 * who physically took an order, and most rows never have a login at all - an
 * external delivery company's rider is exactly that and nothing more.
 *
 * `PATCH :id/login` is the exception, and it is an admin's decision alone. It
 * attaches an account to a courier row, which is what turns that courier into a
 * driver who can sign in and report their own deliveries.
 *
 * Branch staff read the list, because dispatch needs real names rather than a
 * typed uuid. Only an admin may change it - a branch's roster is decided above
 * the shop floor, and the Employee Dashboard says so when the list is empty. A
 * branch manager is no exception: the roster carries a login, and an account
 * that can grant its own branch an account is not a branch-scoped role.
 */
@ApiBearerAuth()
@ApiTags('couriers')
@Roles('employee', 'branch_manager', 'admin')
@Controller('couriers')
export class CouriersController {
  constructor(private readonly couriers: CouriersService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(courierQuerySchema)) query: CourierQuery,
  ): Promise<CourierDto[]> {
    return this.couriers.listForBranch(resolveBranchId(user, query.branchId), query.activeOnly);
  }

  @Roles('admin')
  @Post()
  create(@Body(zodBody(createCourierSchema)) body: CreateCourierInput): Promise<CourierDto> {
    return this.couriers.create(body);
  }

  /**
   * Declared after `POST /` but before nothing that could shadow it: `:id` is the
   * only param route here, and it carries a uuid pipe, so a literal segment added
   * later must still be declared above it.
   */
  @Roles('admin')
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<CourierDto> {
    return this.couriers.findOne(id);
  }

  /**
   * The branch is deliberately absent from the update schema. Moving a courier
   * between branches would rewrite who carried past deliveries; retire the row
   * and add them at the new branch instead.
   */
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateCourierSchema)) body: UpdateCourierInput,
  ): Promise<CourierDto> {
    return this.couriers.update(id, body);
  }

  /**
   * Grant or withdraw this courier's Driver App login.
   *
   * Admin-only and separate from `PATCH :id` on purpose - see the service. The
   * body is `{ enabled }` rather than a `userId`, because who the account is for
   * is already settled: it is the person on this courier record, at the phone
   * number on this courier record. A client naming the user would be a client
   * choosing who gets a credential.
   */
  @Roles('admin')
  @Patch(':id/login')
  setLogin(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(enableDriverLoginSchema)) body: EnableDriverLoginInput,
  ): Promise<CourierDto> {
    return this.couriers.setLoginEnabled(id, body.enabled);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.couriers.softDelete(id);
  }
}
