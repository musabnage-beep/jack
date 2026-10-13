import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api/api_exception.dart';
import '../core/tracking/route_rules.dart';
import '../core/tracking/tracking_rules.dart';
import '../data/tracking_repository.dart';
import '../models/delivery_route.dart';
import '../models/location_fix.dart';
import '../models/order.dart';
import '../state/tracking_controller.dart';

/// How often the route is re-read while the driver is on the road.
///
/// Thirty seconds, which is the server's own recompute floor: asking faster buys
/// the same cached answer back, and asking slower would let the route age past the
/// sixty seconds `remainingSeconds` will count down from, blanking the arrival
/// time between reads for no reason.
const Duration kRoutePollInterval = Duration(seconds: 30);

/// Keeps one order's route current and hands the result to [builder].
///
/// Two screens draw the same journey - the card on the order screen and the
/// full-screen map behind it - and they must never disagree about how far away
/// the door is. One implementation of the polling means there is only one answer
/// to disagree with.
///
/// Three sources feed the view it builds, and which one answers which question
/// matters:
///
/// * The **destination** is the address snapshot already on the screen, not the
///   `destination` field the tracking endpoint also returns. It is the address the
///   order is being delivered to, it is on the phone before any network read, and
///   validating it here means a driver in a lift is told the coordinates are
///   unusable rather than being shown a blank map.
/// * The **driver's position** is the fix this phone's own chip produced, taken
///   from [TrackingController]. It is fresher than the server's copy and still
///   true when the network is not.
/// * The **route, the distance and the arrival time** are the server's, because
///   they are the only part the phone cannot work out. Nothing here measures a
///   straight line and calls it a distance.
class RouteWatch extends StatefulWidget {
  const RouteWatch({
    required this.order,
    required this.destination,
    required this.builder,
    super.key,
  });

  final Order order;

  /// Where the order is going, straight off the address snapshot.
  final Coordinates destination;

  /// Draws the journey. `asked` is false before the first read has answered and
  /// false outside the tracking window, so a caller can tell "no route yet" from
  /// "no route, and here is why".
  final Widget Function(BuildContext context, DeliveryMapView view, bool asked)
  builder;

  @override
  State<RouteWatch> createState() => _RouteWatchState();
}

class _RouteWatchState extends State<RouteWatch> {
  /// Null until a read has answered.
  ///
  /// Deliberately distinct from an unavailable route: "we have not asked" is not
  /// a failure, and the caller shows no arrival line at all in that state rather
  /// than a reason it was never given.
  RouteOutcome? _route;

  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(RouteWatch oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.order.status.isTracked != widget.order.status.isTracked) {
      _schedule();
    }
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  /// Asks for a route only inside the tracking window.
  ///
  /// Outside it the server holds no origin fix for this driver and would answer
  /// `no_origin` every thirty seconds for as long as the screen is open. The view
  /// still builds - the destination pin is exactly what a driver who has not set
  /// off wants - it simply does not ask for an arrival time nobody can compute.
  ///
  /// The same call closes the poll again when the delivery ends, so a delivered,
  /// cancelled or reassigned order stops asking rather than keeping a timer alive
  /// behind a screen the driver has stopped looking at.
  void _schedule() {
    _poll?.cancel();
    _poll = null;

    if (!widget.order.status.isTracked) {
      // Drops the route with the window. Keeping it would leave a countdown
      // running on a delivery that is over.
      if (_route != null) setState(() => _route = null);
      return;
    }

    unawaited(_load());
    _poll = Timer.periodic(kRoutePollInterval, (Timer _) => unawaited(_load()));
  }

  Future<void> _load() async {
    final TrackingRepository tracking = context.read<TrackingRepository>();
    try {
      final RouteOutcome route = await tracking.routeFor(widget.order.id);
      if (!mounted) return;
      setState(() => _route = route);
    } on ApiException catch (_) {
      if (!mounted) return;
      // Our own network rather than the provider's, and from here the app cannot
      // tell which. `unknown` is the one reason that blames nothing specific,
      // which is the honest thing to show for a question that never arrived.
      setState(
        () => _route = const RouteUnavailable(RouteUnavailableReason.unknown),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final TrackingController tracking = context.watch<TrackingController>();

    // Only this order's fix. The controller samples one delivery at a time, and
    // reading its position while it is tracking a different one would pin the
    // driver on the wrong map.
    final LocationFix? fix = tracking.orderId == widget.order.id
        ? tracking.latest
        : null;

    final DeliveryMapView view = DeliveryMapView.of(
      destination: widget.destination,
      driver: fix == null
          ? null
          : Coordinates(latitude: fix.latitude, longitude: fix.longitude),
      route: _route ?? const RouteUnavailable(RouteUnavailableReason.unknown),
      now: DateTime.now(),
    );

    return widget.builder(context, view, _route != null);
  }
}
