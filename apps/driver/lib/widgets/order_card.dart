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
/// The hierarchy is deliberate: the district and street are the largest things
/// on the card, because the address is the only field a driver reads while
/// moving. The order number is there to be quoted on the phone, not scanned, so
/// it is small.
///
/// The cash badge is the exception. An order that needs money collected has to
/// announce itself from across a car park, because the failure mode - handing
/// over the goods and walking away - cannot be undone.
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
                  OrderStatusPill(order.status),
                  const Spacer(),
                  Text(
                    order.orderNumber,
                    style: text.labelSmall?.copyWith(
                      color: c.textTertiary,
                      fontFeatures: tabularFigures,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: Space.md),
              Text(
                address?.district ?? 'استلام من الفرع',
                style: text.titleMedium,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              if (address != null) ...<Widget>[
                const SizedBox(height: Space.xxs),
                Text(
                  address.street,
                  style: text.bodySmall?.copyWith(color: c.textSecondary),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
              const SizedBox(height: Space.md),
              Row(
                children: <Widget>[
                  Icon(
                    Icons.inventory_2_outlined,
                    size: 16,
                    color: c.textTertiary,
                  ),
                  const SizedBox(width: Space.xs),
                  Text(
                    '${formatCount(order.unitCount)} قطعة',
                    style: text.bodySmall?.copyWith(color: c.textSecondary),
                  ),
                  const SizedBox(width: Space.lg),
                  Icon(Icons.schedule_rounded, size: 16, color: c.textTertiary),
                  const SizedBox(width: Space.xs),
                  Expanded(
                    child: Text(
                      formatRelative(order.placedAt),
                      style: text.bodySmall?.copyWith(color: c.textSecondary),
                      overflow: TextOverflow.ellipsis,
                    ),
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
