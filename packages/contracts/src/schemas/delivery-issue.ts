import { z } from 'zod';

import { DELIVERY_ISSUE_STATUSES, DELIVERY_ISSUE_TYPES } from '../delivery-issues.js';
import { paginationQuerySchema, uuidSchema } from './common.js';
import type { DeliveryIssueStatus, DeliveryIssueType } from '../delivery-issues.js';

/**
 * A driver reporting a problem.
 *
 * There is no `orderId` and no `courierId` in the body. Both are facts the
 * server already knows - the order is in the path, the driver is in the token -
 * and accepting either here would be accepting a claim instead of checking one.
 * The route re-reads the delivery leg and refuses an order that is not this
 * driver's, exactly as `GET /driver/orders/:id` does.
 *
 * The note is optional for the six named types because the type already says the
 * thing, and a mandatory box on a motorbike in the rain produces "aa" rather
 * than information. It is required for `other`, where the type says nothing at
 * all and an empty note would leave a dispatcher with a row they cannot act on.
 */
export const reportDeliveryIssueSchema = z
  .object({
    type: z.enum(DELIVERY_ISSUE_TYPES),
    note: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .refine((value) => value.type !== 'other' || (value.note ?? '').length >= 3, {
    path: ['note'],
    message: 'Describe the problem, at least three characters.',
  });
export type ReportDeliveryIssueInput = z.infer<typeof reportDeliveryIssueSchema>;

/**
 * An employee saying they have the issue, or that it is dealt with.
 *
 * Only the two forward moves are expressible. There is no way to put a resolved
 * issue back to `open`, because the row is the branch's record of what the
 * driver said and when somebody answered; an issue that can be re-opened is an
 * issue whose history is a guess.
 *
 * `resolution` is required to resolve and refused to acknowledge. Acknowledging
 * is "I have this", which needs no words; resolving is the end of the trail, and
 * a closed report with nothing written beside it is indistinguishable, a month
 * later, from one nobody ever read.
 *
 * Both branches are strict so that "refused" means refused. Zod strips unknown
 * keys by default, which would turn an acknowledgement carrying words into a
 * silent success with the words thrown away - and the words were going to be
 * sent to a driver standing at a door, so losing them without saying so is the
 * one outcome worse than a 400.
 */
export const actOnDeliveryIssueSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('acknowledged') }).strict(),
  z
    .object({
      status: z.literal('resolved'),
      resolution: z.string().trim().min(3).max(500),
    })
    .strict(),
]);
export type ActOnDeliveryIssueInput = z.infer<typeof actOnDeliveryIssueSchema>;

/**
 * The dispatcher's queue.
 *
 * `status` defaults to nothing rather than to `open`, because this list is read
 * two ways: a shift supervisor wants what is unanswered, and somebody reviewing
 * yesterday wants everything. The screens pick their own default; the contract
 * does not pick one for them.
 */
export const deliveryIssueQuerySchema = paginationQuerySchema.extend({
  status: z.enum(DELIVERY_ISSUE_STATUSES).optional(),
  type: z.enum(DELIVERY_ISSUE_TYPES).optional(),
  branchId: uuidSchema.optional(),
  orderId: uuidSchema.optional(),
  courierId: uuidSchema.optional(),
});
export type DeliveryIssueQuery = z.infer<typeof deliveryIssueQuerySchema>;

/**
 * One report, as every screen receives it.
 *
 * The order number travels with it because a row that names only a uuid is a row
 * a dispatcher has to go and look up, and the whole value of this list is being
 * able to read it at a glance. `courierName` is here for the same reason, and
 * because the question a supervisor asks about a run of issues is usually about
 * a person rather than an order.
 */
export type DeliveryIssueDto = {
  id: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
  courierId: string;
  courierName: string;
  type: DeliveryIssueType;
  note: string | null;
  status: DeliveryIssueStatus;
  /** Who answered it, once somebody has. Null while it is still unread. */
  handledByName: string | null;
  resolution: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
};
