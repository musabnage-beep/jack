'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import {
  DELIVERY_ISSUE_STATUS_LABELS_AR,
  DELIVERY_ISSUE_TYPE_LABELS_AR,
  type DeliveryIssueDto,
} from '@jack/contracts';

import { Badge } from './badge';
import { Button } from './button';
import { EmptyState, ErrorNotice } from './states';
import { TextAreaField } from './field';
import { emptyActionState } from '../lib/action-state';
import { dateTime, relativeTime } from '../lib/format';
import { DELIVERY_ISSUE_STATUS_TONE } from '../lib/labels';
import type { ActionState } from '../lib/action-state';

/**
 * What the drivers are saying, and the two things an employee can say back.
 *
 * The important thing about this component is what it cannot do. There is no
 * button here that touches the order: no cancel, no "mark failed", no release of
 * the driver. Acknowledging says "I have this" and resolving says "here is what
 * happened"; an employee who decides the delivery genuinely cannot go ahead does
 * that on the order itself, through `OrderActions`, with the same reason field
 * and the same audit trail as any other cancellation.
 *
 * That separation is the whole feature. A driver reporting "العميل لا يرد" from
 * outside the right door is reporting a fact, not requesting a cancellation, and
 * a dispatcher screen that put the two one click apart would cancel orders on
 * the strength of a doorbell.
 *
 * The server action arrives as a prop rather than an import so both dashboards
 * can mount this - each has its own `'use server'` module and revalidates its
 * own paths.
 */
export function DeliveryIssues({
  action,
  issues,
  showOrder = false,
  emptyTitle = 'لا توجد بلاغات',
  emptyDescription = 'لم يُبلّغ أي مندوب عن مشكلة. ستظهر البلاغات هنا فور إرسالها.',
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  issues: DeliveryIssueDto[];

  /**
   * True on a branch-wide queue, where the order number is the first thing a
   * dispatcher needs; false on an order's own page, where printing it again
   * beside every report is noise.
   */
  showOrder?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);

  if (issues.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="space-y-md p-lg">
      {state.error !== null && <ErrorNotice message={state.error} />}

      <ul className="space-y-md">
        {issues.map((issue) => (
          <IssueCard key={issue.id} issue={issue} showOrder={showOrder} submit={submit} />
        ))}
      </ul>
    </div>
  );
}

function IssueCard({
  issue,
  showOrder,
  submit,
}: {
  issue: DeliveryIssueDto;
  showOrder: boolean;
  submit: (formData: FormData) => void;
}): ReactNode {
  const [resolving, setResolving] = useState(false);

  return (
    <li className="rounded-md border border-border bg-surface p-lg">
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary">
            {DELIVERY_ISSUE_TYPE_LABELS_AR[issue.type]}
          </p>
          <p className="text-xs text-text-secondary">
            {issue.courierName} · {relativeTime(issue.createdAt)}
            {showOrder && (
              <>
                {' · '}
                <Link
                  href={`/orders/${issue.orderId}`}
                  dir="ltr"
                  className="font-medium text-text-link hover:underline"
                >
                  {issue.orderNumber}
                </Link>
              </>
            )}
          </p>
        </div>
        <Badge tone={DELIVERY_ISSUE_STATUS_TONE[issue.status]}>
          {DELIVERY_ISSUE_STATUS_LABELS_AR[issue.status]}
        </Badge>
      </div>

      {/* The driver's own words, quoted rather than summarised. For `other` this
          is the only description of the problem that exists. */}
      {issue.note !== null && issue.note.length > 0 && (
        <p className="mt-md rounded-md bg-surface-muted px-md py-sm text-sm text-text-primary">
          {issue.note}
        </p>
      )}

      {issue.resolution !== null && issue.resolution.length > 0 && (
        <div className="mt-md border-t border-divider pt-md">
          <p className="text-xs text-text-secondary">
            {issue.handledByName ?? 'الفرع'}
            {issue.resolvedAt === null ? '' : ` · ${dateTime(issue.resolvedAt)}`}
          </p>
          <p className="mt-xxs text-sm text-text-primary">{issue.resolution}</p>
        </div>
      )}

      {issue.status === 'resolved' ? null : (
        <div className="mt-md space-y-md">
          <div className="flex flex-wrap gap-sm">
            {/* Only offered while it is unread. A second acknowledge is refused
                by the server's status guard, and a button that exists to be
                refused is a button that trains people to ignore errors. */}
            {issue.status === 'open' && (
              <form action={submit}>
                <input type="hidden" name="issueId" value={issue.id} />
                <input type="hidden" name="orderId" value={issue.orderId} />
                <input type="hidden" name="status" value="acknowledged" />
                <PendingButton label="أتابعها الآن" variant="secondary" />
              </form>
            )}

            <Button
              variant="ghost"
              aria-expanded={resolving}
              onClick={() => {
                setResolving(!resolving);
              }}
            >
              إغلاق البلاغ
            </Button>
          </div>

          {resolving && (
            <form
              action={submit}
              className="space-y-md rounded-md border border-border bg-surface-muted p-lg"
            >
              <input type="hidden" name="issueId" value={issue.id} />
              <input type="hidden" name="orderId" value={issue.orderId} />
              <input type="hidden" name="status" value="resolved" />
              <TextAreaField
                id={`resolution-${issue.id}`}
                name="resolution"
                label="ما تم بشأنها"
                rows={3}
                required
                minLength={3}
                maxLength={500}
                hint="يُرسل للمندوب كتنبيه ويظهر على شاشته. اكتبه كما تقوله له."
              />
              <div className="flex gap-sm">
                <PendingButton label="إغلاق البلاغ" />
                <Button
                  variant="ghost"
                  onClick={() => {
                    setResolving(false);
                  }}
                >
                  تراجع
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </li>
  );
}

/** Disabled in flight, so a double-click cannot earn somebody an error. */
function PendingButton({
  label,
  variant = 'primary',
}: {
  label: string;
  variant?: 'primary' | 'secondary';
}): ReactNode {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant={variant} disabled={pending}>
      {pending ? 'جارٍ التنفيذ…' : label}
    </Button>
  );
}
