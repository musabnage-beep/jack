import 'package:flutter/material.dart';

import '../core/dates.dart';
import '../core/money.dart';
import '../models/order.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import 'status_pill.dart';

/// One order in a list.
///
/// Reads top to bottom in the order a driver asks the questions: which order is
/// this and where has it got to, who is it for, where are they, and what is it
/// worth. The order number is a thing to quote on the phone rather than to
/// scan, so it is small and set in tabular figures.
///
/// The cash badge breaks that hierarchy on purpose. An order that needs money
/// collected has to announce itself from across a car park, because the failure
/// mode - handing over the goods and walking away - cannot be undone.
class OrderCard extends StatelessWidget {
  const OrderCard({required this.order, required this.onTap, super.key});

  final Order order;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final DeliveryAddress? address = order.deliveryAddress;
    final int cash = order.cashToCollect;

    return Card(
      child: InkWell(
        onTap: onTap,
        borderRadius: Radii.cardRadius,
        child: Padding(
          padding: const EdgeInsets.all(Space.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      order.orderNumber,
                      style: text.labelMedium?.copyWith(
                        color: c.textTertiary,
                        fontFeatures: tabularFigures,
                      ),
                      // The status beside it is the more useful of the two, so
                      // the number is the one that shortens. It is a thing to
                      // quote on the phone, and the whole of it is on the
                      // order screen one tap away.
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  // Flexible, because on a 320dp handset at a large text size
                  // the longest status is wider than the card it sits in, and
                  // a pill that cannot shrink paints over the card's edge.
                  Flexible(child: OrderStatusPill(order.status)),
                ],
              ),
              const SizedBox(height: Space.md),
              Text(
                address?.recipientName ?? 'استلام من الفرع',
                style: text.titleMedium,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              if (address != null) ...<Widget>[
                const SizedBox(height: Space.xxs),
                Text(
                  '${address.district}، ${address.street}',
                  style: text.bodySmall?.copyWith(color: c.textSecondary),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
              const SizedBox(height: Space.md),
              Divider(color: c.divider, height: 1),
              const SizedBox(height: Space.md),
              // Three independent facts, so they wrap instead of competing. On
              // a 320dp handset at the large text size this app honours, the
              // total alone nearly fills the line; letting "when it was
              // placed" fall to a second row keeps all three readable, where
              // one row could only have truncated one of them.
              Wrap(
                spacing: Space.md,
                runSpacing: Space.xs,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  Text(
                    formatMoney(order.totals.total),
                    style: text.titleSmall?.copyWith(
                      fontFeatures: tabularFigures,
                    ),
                  ),
                  Text(
                    '· ${formatCount(order.unitCount)} قطعة',
                    style: text.bodySmall?.copyWith(color: c.textTertiary),
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Icon(
                        Icons.schedule_rounded,
                        size: 16,
                        color: c.textTertiary,
                      ),
                      const SizedBox(width: Space.xs),
                      Flexible(
                        child: Text(
                          formatRelative(order.placedAt),
                          style: text.bodySmall?.copyWith(
                            color: c.textSecondary,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
              if (cash > 0) ...<Widget>[
                const SizedBox(height: Space.md),
                CashBadge(amount: cash),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// "Collect this much, in cash."
///
/// Loud on purpose, and repeated on both the list and the detail screen. Of
/// everything on a driver's phone this is the one fact that costs real money to
/// miss.
class CashBadge extends StatelessWidget {
  const CashBadge({required this.amount, super.key});

  final int amount;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.sm,
      ),
      decoration: BoxDecoration(
        color: c.warningSurface,
        borderRadius: BorderRadius.circular(Radii.sm),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.payments_outlined, size: 18, color: c.warning),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              'يُحصّل نقداً: ${formatMoney(amount)}',
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: c.warning,
                fontWeight: FontWeight.w700,
                fontFeatures: tabularFigures,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
