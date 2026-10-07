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
  branchStatsQuerySchema,
  createBranchSchema,
  nearestBranchQuerySchema,
  updateBranchSchema,
  updateBranchSettingsSchema,
  type BranchDetail,
  type BranchStatsQuery,
  type BranchStatsReport,
  type BranchSummary,
  type CreateBranchInput,
  type NearestBranchQuery,
  type UpdateBranchInput,
  type UpdateBranchSettingsInput,
} from '@jack/contracts';

import { assertBranchAccess, resolveReportBranchId } from '../auth/branch-scope';
import { CurrentUser, Public, Roles } from '../auth/decorators';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import { BranchesService } from './branches.service';
import type { RequestUser } from '../auth/auth.types';

@ApiTags('branches')
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  /** The list a customer picks from before they have chosen anything. */
  @Public()
  @Get()
  list(): Promise<BranchSummary[]> {
    return this.branches.listActive();
  }

  /**
   * Declared before `:id` so the literal segment wins the match, and kept
   * public because the app resolves a branch before anyone signs in.
   */
  @Public()
  @Get('nearest')
  nearest(
    @Query(zodQuery(nearestBranchQuerySchema)) query: NearestBranchQuery,
  ): Promise<BranchSummary[]> {
    return this.branches.findNearest(query);
  }

  /** Admin list: includes deactivated branches, which staff still administer. */
  @ApiBearerAuth()
  @Roles('admin')
  @Get('manage')
  listAll(): Promise<BranchSummary[]> {
    return this.branches.listAll();
  }

  /**
   * Branch statistics, for the one dashboard both roles use.
   *
   * Declared above `:id` so the literal segment wins the match, exactly as
   * `manage` and `nearest` are.
   *
   * One endpoint serves both "all branches" and "this branch". An admin who names
   * no branch gets every branch; an admin who names one gets that one; branch
   * staff get their own and nothing else, whatever `?branchId=` says.
   * `resolveReportBranchId` is what makes that true, and it reads the branch the
   * guard loaded from the database, never the query string.
   */
  @ApiBearerAuth()
  @Roles('admin', 'branch_manager')
  @Get('stats')
  stats(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(branchStatsQuerySchema)) query: BranchStatsQuery,
  ): Promise<BranchStatsReport> {
    return this.branches.stats(resolveReportBranchId(user, query.branchId), query);
  }

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<BranchDetail> {
    return this.branches.findById(id);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post()
  create(@Body(zodBody(createBranchSchema)) body: CreateBranchInput): Promise<BranchDetail> {
    return this.branches.create(body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateBranchSchema)) body: UpdateBranchInput,
  ): Promise<BranchDetail> {
    return this.branches.update(id, body);
  }

  /**
   * The operational settings of one branch.
   *
   * Open to that branch's own manager, and `assertBranchAccess` is what makes
   * "own" mean something: the id in the path is compared against the branch the
   * guard read from the database, so pointing this at another branch is a 403
   * rather than an edit. An admin passes that check unconditionally and may use
   * this route or the wider `PATCH :id`.
   *
   * What a branch manager cannot reach from here is as important as what they
   * can. `code`, `name`, `address`, `city`, `coordinates` and `isActive` are not
   * in `updateBranchSettingsSchema` at all, so this route cannot move a branch on
   * the map or take it out of service - those stay admin-only above.
   */
  @ApiBearerAuth()
  @Roles('admin', 'branch_manager')
  @Patch(':id/settings')
  updateSettings(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateBranchSettingsSchema)) body: UpdateBranchSettingsInput,
  ): Promise<BranchDetail> {
    assertBranchAccess(user, id);
    return this.branches.updateSettings(id, body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.branches.softDelete(id);
  }
}
