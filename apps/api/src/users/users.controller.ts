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
  createStaffSchema,
  resetStaffPasswordSchema,
  updateUserSchema,
  userQuerySchema,
  type CreateStaffInput,
  type Paginated,
  type ResetStaffPasswordInput,
  type UpdateUserInput,
  type UserDto,
  type UserQuery,
} from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { UsersService } from './users.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * Accounts, for the Admin Dashboard's Users and Employees screens.
 *
 * One controller rather than two, because customers and staff are one table and
 * one set of rules; the two screens are the same list under different `role`
 * filters. Splitting them would mean two places to keep the last-admin guard.
 *
 * Admin only, with exactly one exception: a branch manager may *read* the roster
 * of their own branch, because managing a branch's staff starts with being able
 * to see who they are. Everything that changes an account stays with an admin -
 * `POST` mints a credential, `PATCH` can move someone between branches or make
 * them an admin, and the last-admin guard has to be reasoned about in one place.
 *
 * An `employee` is not on that exception. Reading the roster is a management act,
 * and an employee has no business with the branch's staff list.
 */
@ApiBearerAuth()
@ApiTags('users')
@Roles('admin')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /**
   * The scope is decided inside the service, from the session rather than the
   * query, so a branch manager passing `?branchId=` or `?role=customer` can only
   * narrow their own view and never widen it.
   */
  @Roles('admin', 'branch_manager')
  @Get()
  list(
    @CurrentUser() actor: RequestUser,
    @Query(zodQuery(userQuerySchema)) query: UserQuery,
  ): Promise<Paginated<UserDto>> {
    return this.users.list(actor, query);
  }

  @Post()
  create(@Body(zodBody(createStaffSchema)) body: CreateStaffInput): Promise<UserDto> {
    return this.users.createStaff(body);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<UserDto> {
    return this.users.findOne(id);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateUserSchema)) body: UpdateUserInput,
  ): Promise<UserDto> {
    return this.users.update(actor, id, body);
  }

  /**
   * Separate from `PATCH` so a password can never ride along with a routine
   * edit: setting one ends the holder's sessions, which is not something that
   * should happen as a side effect of correcting a name.
   */
  @Post(':id/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(resetStaffPasswordSchema)) body: ResetStaffPasswordInput,
  ): Promise<void> {
    await this.users.resetPassword(actor, id, body.newPassword);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.users.softDelete(actor, id);
  }
}
