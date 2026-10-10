import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  actOnDeliveryIssueSchema,
  deliveryIssueQuerySchema,
  type ActOnDeliveryIssueInput,
  type DeliveryIssueDto,
  type DeliveryIssueQuery,
  type Paginated,
} from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { DeliveryIssuesService } from './delivery-issues.service';
import { zodBody, zodQuery } from '../common/validation/zod.pipe';
import type { RequestUser } from '../auth/auth.types';

/**
 * What the branch does with a driver's report.
 *
 * Two routes, and the absence of a third is the point: there is nothing here
 * that changes an order. An employee who reads "العنوان غير صحيح" and decides
 * the delivery cannot happen goes to `POST /orders/:id/actions` to say so, with
 * the same reason field and the same audit trail as any other cancellation.
 * Routing that decision through the report would hide a state change behind a
 * word like "resolve" and make the resolution screen the most dangerous button
 * in the dashboard.
 *
 * `POST :issueId/actions` rather than `PATCH :issueId` for the reason the driver
 * order routes use the same shape: the client sends what it wants to happen and
 * the server decides what that means. A `PATCH { status: 'resolved' }` reads as
 * a client assigning a column, and would invite the next field - `resolvedAt`,
 * `handledById` - to arrive from the browser too.
 *
 * No idempotency key. A second acknowledge is refused by the status guard in the
 * service, which is a better defence than a key because it also covers the
 * second employee, on a different machine, with a different key.
 */
@ApiBearerAuth()
@ApiTags('delivery-issues')
@Roles('employee', 'branch_manager', 'admin')
@Controller('delivery-issues')
export class DeliveryIssuesController {
  constructor(private readonly issues: DeliveryIssuesService) {}

  /**
   * The queue. Oldest first - see `DeliveryIssuesService.page`.
   *
   * `branchId` is accepted but cannot widen the answer: the service merges the
   * caller's own scope over it, so an employee asking about another branch is
   * shown their own. An admin omitting it is shown every branch, which is the
   * one reader for whom "all reports everywhere" is a sensible screen.
   */
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(zodQuery(deliveryIssueQuerySchema)) query: DeliveryIssueQuery,
  ): Promise<Paginated<DeliveryIssueDto>> {
    return this.issues.listForStaff(user, query);
  }

  /**
   * "I have this" or "here is what happened."
   *
   * Resolving demands a sentence. The driver is told what the branch decided,
   * and an empty resolution would turn that message into a notification that
   * says nothing - which is worse than silence, because it closes the loop in
   * the driver's app without closing it in their head.
   */
  @Post(':issueId/actions')
  act(
    @CurrentUser() user: RequestUser,
    @Param('issueId', ParseUUIDPipe) issueId: string,
    @Body(zodBody(actOnDeliveryIssueSchema)) body: ActOnDeliveryIssueInput,
  ): Promise<DeliveryIssueDto> {
    return this.issues.act(user, issueId, body);
  }
}
