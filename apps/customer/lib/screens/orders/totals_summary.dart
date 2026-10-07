import 'package:flutter/material.dart';

import '../../core/money.dart';
import '../../models/enums.dart';
import '../../models/quote.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/price_text.dart';

/// The money breakdown, shown identically at checkout and on the receipt.
///
/// One widget for both because they must agree: a checkout that lays the lines
/// out differently from the order it produces makes a customer wonder what
/// changed, and the answer - nothing - is not one they can reach by looking.
///
/// Nothing is added up here. Every figure is read straight off [OrderTotals],
/// which is what the server charged or will charge.
class TotalsSummary extends StatelessWidget {
  const TotalsSummary({
    required this.totals,
    required this.fulfillmentType,
    super.key,
    this.couponCode,
  });

  final OrderTotals totals;
  final FulfillmentType fulfillmentType;
  final String? couponCode;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? coupon = couponCode;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: colors.surfaceMuted,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        children: <Widget>[
          _Line(label: 'المجموع الفرعي', value: totals.subtotal),
          if (totals.hasDiscount)
            _Line(
              label: coupon == null ? 'الخصم' : 'الخصم ($coupon)',
              value: -totals.discount,
              color: colors.success,
            ),
          if (fulfillmentType == FulfillmentType.delivery)
            _Line(
              label: 'رسوم التوصيل',
              value: totals.deliveryFee,
              // "Free" is the point of the line; a formatted 0.00 makes the
              // customer read the digits to find that out.
              replacement: totals.isDeliveryFree ? 'مجاني' : null,
              color: totals.isDeliveryFree ? colors.success : null,
            ),
          _Line(
            label:
                'ضريبة القيمة المضافة '
                '(${formatBasisPoints(totals.vatBasisPoints)})',
            value: totals.vatAmount,
          ),
          const SizedBox(height: Space.sm),
          Divider(color: colors.border, height: Space.lg),
          Row(
            children: <Widget>[
              Text('الإجمالي', style: text.titleSmall),
              const Spacer(),
              PriceText(
                totals.total,
                style: text.titleMedium,
                color: colors.primary,
              ),
            ],
          ),
          if (totals.pricesIncludeVat) ...<Widget>[
            const SizedBox(height: Space.xs),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: Text(
                'الأسعار شاملة ضريبة القيمة المضافة',
                style: text.labelSmall?.copyWith(color: colors.textTertiary),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({
    required this.label,
    required this.value,
    this.replacement,
    this.color,
  });

  final String label;
  final int value;

  /// Replaces the money figure with a word. "مجاني" is the only current use:
  /// a free delivery line reading "0.00 ر.س" tells the customer what they paid
  /// but not why it was nothing.
  final String? replacement;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? fixed = replacement;

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.sm),
      child: Row(
        children: <Widget>[
          Text(
            label,
            style: text.bodySmall?.copyWith(color: colors.textSecondary),
          ),
          const Spacer(),
          if (fixed != null)
            Text(
              fixed,
              style: text.bodySmall?.copyWith(
                color: color ?? colors.textPrimary,
              ),
            )
          else
            Text(
              formatMoney(value),
              style: text.bodySmall?.copyWith(color: color),
            ),
        ],
      ),
    );
  }
}
