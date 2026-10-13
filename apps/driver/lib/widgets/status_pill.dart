import 'package:flutter/material.dart';

import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// An order's status, as a tinted label.
///
/// Colour is never the only carrier: every pill also says its status in words,
/// because a driver who cannot distinguish the green from the amber still has to
/// be able to work.
class OrderStatusPill extends StatelessWidget {
  const OrderStatusPill(this.status, {super.key});

  final OrderStatus status;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final (Color background, Color foreground) = switch (status) {
      OrderStatus.delivered => (c.successSurface, c.success),
      OrderStatus.cancelled ||
      OrderStatus.deliveryFailed => (c.errorSurface, c.error),
      OrderStatus.arrived ||
      OrderStatus.outForDelivery ||
      OrderStatus.pickedUp ||
      OrderStatus.driverAccepted => (c.warningSurface, c.warning),
      // The one status that is a question rather than a report, so it is the
      // one that gets the accent colour. A driver scanning a list needs the
      // order waiting on them to be the thing their eye lands on.
      OrderStatus.courierAssigned => (c.primarySurface, c.onPrimarySurface),
      _ => (c.surfaceMuted, c.textSecondary),
    };

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.xs,
      ),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(Radii.pill),
      ),
      child: Text(
        status.label,
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          color: foreground,
          fontWeight: FontWeight.w600,
        ),
        // Only ever reached on a narrow handset at a large text size, where the
        // alternative is the pill painting over the edge of the card it sits
        // in. The colour still carries the status when the word cannot.
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }
}

/// The driver's own availability, in the same visual language.
class AvailabilityPill extends StatelessWidget {
  const AvailabilityPill(this.availability, {super.key});

  final DriverAvailability availability;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final (Color background, Color foreground) = switch (availability) {
      DriverAvailability.online => (c.successSurface, c.success),
      DriverAvailability.busy => (c.warningSurface, c.warning),
      DriverAvailability.offline => (c.surfaceMuted, c.textSecondary),
    };

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.xs,
      ),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(Radii.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              color: foreground,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: Space.sm),
          Text(
            availability.label,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: foreground,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}
