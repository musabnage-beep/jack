import 'dart:async';

import 'package:flutter/material.dart';

import '../core/dates.dart';
import '../core/distance.dart';
import '../core/handoff.dart';
import '../core/tracking/route_rules.dart';
import '../models/delivery_route.dart';
import '../models/order.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/brand_chrome.dart';
import '../widgets/delivery_map.dart';
import '../widgets/route_watch.dart';

/// The journey, full screen, and nothing else.
///
/// Four things and no fifth: the road line, where the driver is, where the door
/// is, and how long until they meet - plus the one button that hands the
/// turn-by-turn to the map app the driver already trusts. Everything about the
/// order is one back-tap away on the screen this was opened from, so repeating
/// any of it here would cost the map the space it was opened for.
///
/// Pushed rather than routed. There is no URL for "look at this map", and a
/// deep link that produced one would put a stranger's address on screen for an
/// order this driver may not be carrying.
class DeliveryMapScreen extends StatelessWidget {
  const DeliveryMapScreen({
    required this.order,
    required this.address,
    super.key,
  });

  final Order order;
  final DeliveryAddress address;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: BrandAppBar(title: 'الخريطة', subtitle: order.orderNumber),
      body: RouteWatch(
        order: order,
        destination: Coordinates(
          latitude: address.latitude,
          longitude: address.longitude,
        ),
        builder: (BuildContext context, DeliveryMapView view, bool asked) =>
            Stack(
              fit: StackFit.expand,
              children: <Widget>[
                // Fills the screen, corners square. A rounded full-screen map
                // leaves four slivers of background that read as a rendering
                // fault.
                DeliveryMap(
                  view: view,
                  height: null,
                  borderRadius: BorderRadius.zero,
                ),
                PositionedDirectional(
                  start: kScreenPadding,
                  end: kScreenPadding,
                  bottom: kScreenPadding,
                  child: SafeArea(
                    top: false,
                    child: _Overlay(view: view, address: address, asked: asked),
                  ),
                ),
              ],
            ),
      ),
    );
  }
}

/// The arrival time and the navigation button, floating over the map.
class _Overlay extends StatelessWidget {
  const _Overlay({
    required this.view,
    required this.address,
    required this.asked,
  });

  final DeliveryMapView view;
  final DeliveryAddress address;
  final bool asked;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: Radii.cardRadius,
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          _Eta(view: view, asked: asked),
          const SizedBox(height: Space.md),
          Text(
            address.oneLine,
            style: text.bodySmall?.copyWith(color: c.textSecondary),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: Space.lg),
          FilledButton.icon(
            onPressed: () => unawaited(navigateToAddress(context, address)),
            icon: const Icon(Icons.navigation_rounded),
            label: const Text('ابدأ الملاحة'),
          ),
        ],
      ),
    );
  }
}

/// How long until the door, or the reason nobody can say.
///
/// Never a blank line. An empty space where a number belongs reads as "still
/// loading" and invites a driver to wait for an arrival time that is not coming.
class _Eta extends StatelessWidget {
  const _Eta({required this.view, required this.asked});

  final DeliveryMapView view;
  final bool asked;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final CoordinateProblem? problem = view.destinationProblem;
    if (problem != null) {
      return Text(
        '${problem.label} استخدم العنوان المكتوب أو اتصل بالعميل.',
        style: text.bodyMedium?.copyWith(color: c.warning),
      );
    }

    return switch (view.eta) {
      EtaKnown(
        :final int remainingSeconds,
        :final int distanceMeters,
        :final bool arriving,
      ) =>
        Row(
          children: <Widget>[
            Expanded(
              child: Text(
                arriving
                    ? 'يوشك على الوصول'
                    : 'الوصول بعد ${formatRemaining(remainingSeconds)}',
                style: text.titleMedium?.copyWith(fontFeatures: tabularFigures),
              ),
            ),
            Text(
              '${formatDistance(distanceMeters)} على الطريق',
              style: text.bodySmall?.copyWith(
                color: c.textSecondary,
                fontFeatures: tabularFigures,
              ),
            ),
          ],
        ),

      EtaMissing(:final RouteUnavailableReason reason) when asked => Text(
        reason.label,
        style: text.bodyMedium?.copyWith(color: c.textSecondary),
      ),

      // Not asked yet, and "we have not asked" is not a failure to report.
      EtaMissing() => Text(
        'جارٍ حساب الطريق…',
        style: text.bodyMedium?.copyWith(color: c.textSecondary),
      ),
    };
  }
}
