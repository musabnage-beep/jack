import 'package:flutter/material.dart';

import '../core/money.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// A price, always formatted the one way.
///
/// Takes halalas, never a formatted string and never a double. Every widget
/// that formats its own price is a place where a rounding rule can differ from
/// the server's, and the server's is the only one that counts.
class PriceText extends StatelessWidget {
  const PriceText(
    this.halalas, {
    super.key,
    this.style,
    this.color,
    this.withSymbol = true,
  });

  final int halalas;
  final TextStyle? style;
  final Color? color;
  final bool withSymbol;

  @override
  Widget build(BuildContext context) {
    final TextStyle base =
        style ?? Theme.of(context).textTheme.titleMedium ?? const TextStyle();

    return Text(
      formatMoney(halalas, withSymbol: withSymbol),
      style: base.copyWith(
        color: color ?? context.colors.textPrimary,
        fontFeatures: tabularFigures,
      ),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
  }
}

/// The "was" price beside a discounted one.
///
/// Struck through *and* dimmed *and* smaller. A strikethrough alone is easy to
/// miss at 14px, and colour alone would not survive a greyscale screenshot or a
/// customer who cannot distinguish it.
class ComparePriceText extends StatelessWidget {
  const ComparePriceText(this.halalas, {super.key});

  final int halalas;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return Text(
      formatMoney(halalas),
      style: Theme.of(context).textTheme.bodySmall?.copyWith(
        color: colors.textTertiary,
        decoration: TextDecoration.lineThrough,
        decorationColor: colors.textTertiary,
        fontFeatures: tabularFigures,
      ),
      maxLines: 1,
    );
  }
}

/// The "-25٪" badge. Takes basis points, because that is what the API deals in.
///
/// Purple and stadium-shaped, which is how the reference pack draws it on a
/// product card. It used to be a red rounded rectangle - red is the colour this
/// app uses for *errors*, and a card with a red chip on it reads at a glance as
/// a card with something wrong on it rather than a bargain.
class DiscountBadge extends StatelessWidget {
  const DiscountBadge(this.basisPoints, {super.key});

  final int basisPoints;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.sm,
        vertical: Space.xxs,
      ),
      decoration: ShapeDecoration(
        color: colors.primary,
        shape: const StadiumBorder(),
      ),
      child: Text(
        '-${formatDiscountPercent(basisPoints)}',
        // Pinned LTR. A leading `-` is a *neutral* character to the
        // bidirectional algorithm, so in this app's RTL paragraphs it was
        // reordered to the visual right and the badge printed "17٪-". The
        // reference pack draws the sign on the number's left, which is also
        // the only place a minus means anything.
        textDirection: TextDirection.ltr,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: colors.onPrimary,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}
