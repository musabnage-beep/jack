import 'package:flutter/material.dart';

import '../core/labels.dart';
import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The order's state, as a pill.
///
/// Colour is never the only signal: every badge carries an icon and the words
/// as well, so it survives a greyscale screenshot and a customer who cannot
/// separate the green from the amber.
class OrderStatusBadge extends StatelessWidget {
  const OrderStatusBadge(this.status, {super.key, this.dense = false});

  final OrderStatus status;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final (Color surface, Color foreground) = switch (status) {
      OrderStatus.pending => (colors.warningSurface, colors.warning),
      OrderStatus.delivered => (colors.successSurface, colors.success),
      OrderStatus.cancelled ||
      OrderStatus.deliveryFailed => (colors.errorSurface, colors.error),
      _ => (colors.infoSurface, colors.info),
    };

    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: dense ? Space.sm : Space.md,
        vertical: dense ? Space.xxs : Space.xs,
      ),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(Radii.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Icon(status.icon, size: dense ? 12 : 14, color: foreground),
          const SizedBox(width: Space.xs),
          Text(
            status.label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: foreground,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

/// A neutral tinted pill for anything that is not an order status - a payment
/// state, a coupon note, a line-level warning.
class InfoPill extends StatelessWidget {
  const InfoPill({
    required this.text,
    required this.tone,
    super.key,
    this.icon,
  });

  final String text;
  final PillTone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final (Color surface, Color foreground) = switch (tone) {
      PillTone.neutral => (colors.surfaceMuted, colors.textSecondary),
      PillTone.info => (colors.infoSurface, colors.info),
      PillTone.success => (colors.successSurface, colors.success),
      PillTone.warning => (colors.warningSurface, colors.warning),
      PillTone.error => (colors.errorSurface, colors.error),
    };
    final IconData? glyph = icon;

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.xs,
      ),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(Radii.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          if (glyph != null) ...<Widget>[
            Icon(glyph, size: 14, color: foreground),
            const SizedBox(width: Space.xs),
          ],
          Flexible(
            child: Text(
              text,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: foreground,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

enum PillTone { neutral, info, success, warning, error }
