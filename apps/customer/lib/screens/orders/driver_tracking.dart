import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/dates.dart';
import '../../core/distance.dart';
import '../../core/tracking/route_rules.dart';
import '../../models/delivery_route.dart';
import '../../models/order.dart';
import '../../models/tracking.dart';
import '../../state/tracking_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/tracking_map.dart';

/// Where the driver is, on the order they are carrying.
///
/// The widget owns the subscription as well as the drawing, because the two
/// questions have the same answer: this is on screen exactly while the order is
/// in its tracking window, and so is the room subscription behind it. Splitting
/// them would let a screen keep a room open for an order it had stopped showing.
///
/// It draws **nothing** unless the server has said both that tracking is on and
/// where the driver is. An empty space is a customer who looks again in a
/// minute; a marker that is actually a guess is a customer standing in the
/// street.
class DriverTracking extends StatefulWidget {
  const DriverTracking({required this.order, super.key});

  final Order order;

  @override
  State<DriverTracking> createState() => _DriverTrackingState();
}

class _DriverTrackingState extends State<DriverTracking> {
  /// Read once, and kept, so that [dispose] can leave the room. Looking the
  /// controller up from a context that is being torn down is not allowed, and
  /// skipping the release would leak the subscription.
  late final TrackingController _tracking = context.read<TrackingController>();

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(DriverTracking oldWidget) {
    super.didUpdateWidget(oldWidget);
    // The detail screen re-reads the order every fifteen seconds, so this is
    // where the window closing on the server becomes the map closing here.
    if (oldWidget.order.id != widget.order.id ||
        oldWidget.order.status != widget.order.status) {
      _sync();
    }
  }

  @override
  void dispose() {
    unawaited(_tracking.stop());
    super.dispose();
  }

  void _sync() {
    if (widget.order.status.isTracked) {
      unawaited(_tracking.watch(widget.order.id));
    } else {
      unawaited(_tracking.stop());
    }
  }

  @override
  Widget build(BuildContext context) {
    final TrackingController tracking = context.watch<TrackingController>();

    // The controller is shared, and a screen that has just been pushed over
    // this one may already have pointed it at a different order.
    if (tracking.orderId != widget.order.id) return const SizedBox.shrink();

    final OrderTracking? state = tracking.tracking;
    final DriverLocation? at = state?.location;
    if (!tracking.hasLivePosition || state == null || at == null) {
      return const SizedBox.shrink();
    }

    return _TrackingCard(
      driverName: state.driverName,
      at: at,
      // Built here rather than in the card, so that the one place the clock is
      // read is the one place the arrival time is decided. A `DateTime.now()`
      // further down the tree would let the countdown and the age beside it be
      // computed a frame apart.
      view: TrackingMapView.of(tracking: state, now: DateTime.now()),
      isStale: tracking.isStale,
      isConnected: tracking.isConnected,
    );
  }
}

class _TrackingCard extends StatelessWidget {
  const _TrackingCard({
    required this.driverName,
    required this.at,
    required this.view,
    required this.isStale,
    required this.isConnected,
  });

  final String? driverName;
  final DriverLocation at;
  final TrackingMapView view;
  final bool isStale;
  final bool isConnected;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    // The name is the driver's own, and it is the whole reason this line is
    // warmer than a status badge. Without one the sentence still has to work,
    // so it falls back to the role rather than to an empty space.
    final String name = driverName?.trim() ?? '';
    final String headline = name.isEmpty
        ? 'السائق في الطريق إليك'
        : '$name في الطريق إليك';

    // The gap below belongs to the card rather than to the screen, because the
    // card is the thing that comes and goes and a screen-owned spacer would
    // leave a hole on every order that is not on the road.
    return Container(
      margin: const EdgeInsets.only(bottom: Space.xl),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: colors.surfaceMuted,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          TrackingMap(view: view, isStale: isStale),
          Padding(
            padding: const EdgeInsets.all(Space.lg),
            child: _Details(
              headline: headline,
              at: at,
              eta: view.eta,
              isStale: isStale,
              isConnected: isConnected,
            ),
          ),
        ],
      ),
    );
  }
}

/// Everything the map cannot say: who, how fresh, how long, how far.
class _Details extends StatelessWidget {
  const _Details({
    required this.headline,
    required this.at,
    required this.eta,
    required this.isStale,
    required this.isConnected,
  });

  final String headline;
  final DriverLocation at;
  final EtaView eta;
  final bool isStale;
  final bool isConnected;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          children: <Widget>[
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: colors.primarySurface,
                shape: BoxShape.circle,
              ),
              child: Icon(
                Icons.delivery_dining_rounded,
                size: 22,
                color: colors.primary,
              ),
            ),
            const SizedBox(width: Space.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(headline, style: text.titleSmall),
                  const SizedBox(height: Space.xxs),
                  _Freshness(
                    at: at,
                    isStale: isStale,
                    isConnected: isConnected,
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: Space.md),
        _Arrival(eta: eta),
        // Offered only on a fix that is still current. A button labelled
        // "show on the map" next to a nine-minute-old reading would hand the
        // customer a pin in an app that has no way of telling them how old it is.
        if (!isStale) ...<Widget>[
          const SizedBox(height: Space.xs),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              onPressed: () => unawaited(_openMap(context)),
              icon: const Icon(Icons.map_outlined, size: 18),
              label: const Text('عرض على الخريطة'),
            ),
          ),
        ],
      ],
    );
  }

  /// Hands the last-known point to whatever map app the phone has.
  ///
  /// The full-screen version, and a handoff rather than a feature: the embedded
  /// map above has no search, no street view and no way to look up a road name,
  /// and the app the customer already has does all three. A refusal is silent -
  /// the position is on screen in words and in a picture already, and a snackbar
  /// about a missing map app is noise.
  Future<void> _openMap(BuildContext context) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final String point = '${at.latitude},${at.longitude}';
    final bool opened = await launchUrl(
      Uri.parse('geo:$point?q=$point'),
      mode: LaunchMode.externalApplication,
    );
    if (opened) return;

    // No handler for `geo:` - an iPhone, or an Android with no map installed.
    final bool viaBrowser = await launchUrl(
      Uri.https('maps.google.com', '/', <String, String>{'q': point}),
      mode: LaunchMode.externalApplication,
    );
    if (!viaBrowser) {
      messenger.showSnackBar(
        const SnackBar(content: Text('تعذر فتح تطبيق الخرائط على جهازك.')),
      );
    }
  }
}

/// How long the wait is, or one sentence saying nobody knows.
///
/// There is no third rendering. An arrival time this app could not get is not an
/// empty space and not a spinner - both read as "coming shortly", which is the
/// one thing that must not be implied by accident. It is a sentence, in the muted
/// colour that everything else on this card uses for "we are telling you less
/// than you asked for".
///
/// Nothing here computes a time. [EtaView] already decided, from the route's own
/// `computedAt`, whether there is a number at all; this only chooses words.
class _Arrival extends StatelessWidget {
  const _Arrival({required this.eta});

  final EtaView eta;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    switch (eta) {
      case EtaKnown(
        :final int remainingSeconds,
        :final int distanceMeters,
        :final bool arriving,
      ):
        return Row(
          children: <Widget>[
            Icon(Icons.schedule_rounded, size: 16, color: colors.primary),
            const SizedBox(width: Space.sm),
            Text(
              arriving
                  ? 'يوشك على الوصول'
                  : 'الوصول بعد ${formatRemaining(remainingSeconds)}',
              style: text.bodyMedium?.copyWith(
                color: colors.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            const Spacer(),
            Text(
              '${formatDistance(distanceMeters)} على الطريق',
              style: text.bodySmall?.copyWith(color: colors.textSecondary),
            ),
          ],
        );
      case EtaMissing(:final RouteUnavailableReason reason):
        return Row(
          children: <Widget>[
            Icon(Icons.schedule_rounded, size: 16, color: colors.textTertiary),
            const SizedBox(width: Space.sm),
            Expanded(
              child: Text(
                reason.label,
                style: text.bodySmall?.copyWith(color: colors.textSecondary),
              ),
            ),
          ],
        );
    }
  }
}

/// How much the position on screen can be trusted, said out loud.
///
/// Three states, and they are genuinely different things. A live fix means the
/// driver is where this says. A stale one means they were there, some minutes
/// ago, and the app does not know where they are now. A dropped socket means
/// this phone stopped listening - which is the app's problem, not the driver's,
/// and saying so is what stops a customer concluding the van broke down.
class _Freshness extends StatelessWidget {
  const _Freshness({
    required this.at,
    required this.isStale,
    required this.isConnected,
  });

  final DriverLocation at;
  final bool isStale;
  final bool isConnected;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final (String label, Color tone) = switch ((isConnected, isStale)) {
      (false, _) => (
        'لا يوجد اتصال · آخر تحديث ${formatRelative(at.recordedAt)}',
        colors.warning,
      ),
      (true, true) => (
        'آخر تحديث ${formatRelative(at.recordedAt)}',
        colors.warning,
      ),
      (true, false) => ('يتم تحديث الموقع مباشرة', colors.success),
    };

    return Row(
      children: <Widget>[
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: tone, shape: BoxShape.circle),
        ),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Text(label, style: text.bodySmall?.copyWith(color: tone)),
        ),
      ],
    );
  }
}
