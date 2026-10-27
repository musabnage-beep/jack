import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/realtime/realtime_client.dart';
import '../data/tracking_repository.dart';
import '../models/tracking.dart';

/// How often the screen is redrawn while nothing new has arrived.
///
/// "آخر تحديث منذ دقيقتين" has to become "منذ 3 دقائق" on its own, and a fix has
/// to cross into stale on its own, because the moment that matters most - the
/// driver's phone going quiet - is by definition the moment no event arrives to
/// trigger a rebuild. Ten seconds is finer than the minute the text is rounded
/// to, so the number is never visibly behind.
const Duration kTrackingTickInterval = Duration(seconds: 10);

/// How often the snapshot is re-read while the driver is on the road.
///
/// The socket carries positions and nothing else, so the route and the arrival
/// time it implies only ever arrive on a REST read. Thirty seconds is the
/// server's own recompute floor - asking faster buys a repeat of the answer - and
/// it sits inside the route's sixty-second freshness window, so the arrival time
/// does not blink out between reads.
///
/// Without this the map would open with one route and then keep it: the marker
/// would move while the line behind it stayed where the driver was a quarter of
/// an hour ago, which is the most convincing kind of wrong this screen can be.
const Duration kRoutePollInterval = Duration(seconds: 30);

/// One order's live map.
///
/// Built around a single rule: **the screen may only ever say something the
/// server has actually told it.** Two failure modes follow from breaking it, and
/// both are worse than showing nothing.
///
/// The first is drawing a stale fix as a live one. A customer who sees a marker
/// two streets away goes downstairs; if that fix is nine minutes old they stand
/// in the rain. So a position is never presented without its age, and once it
/// passes the server's own `staleAfter` the screen says "آخر تحديث منذ ..."
/// rather than implying the driver is there now.
///
/// The second is drawing a fix at all after the window has shut. Tracking stops
/// on the server's word - `isTracking`, or a `delivery.tracking.stopped` event -
/// and never on a timeout, because "the delivery finished" and "the phone went
/// quiet" decide whether somebody keeps waiting at the door.
///
/// It also never lets an old fix overwrite a newer one. A driver's phone
/// flushing its queue after a dead spot delivers older readings behind newer
/// ones as a matter of routine; a screen that trusted arrival order would walk
/// the marker back down the street.
class TrackingController extends ChangeNotifier {
  TrackingController({
    required TrackingRepository repository,
    required RealtimeClient realtime,
    DateTime Function()? clock,
  }) : _repository = repository,
       _realtime = realtime,
       _clock = clock ?? DateTime.now;

  final TrackingRepository _repository;
  final RealtimeClient _realtime;
  final DateTime Function() _clock;

  StreamSubscription<RealtimeEvent>? _events;
  StreamSubscription<bool>? _connection;
  Timer? _tick;
  Timer? _routePoll;

  String? _orderId;

  /// The order being watched, if any.
  String? get orderId => _orderId;

  OrderTracking? _tracking;

  /// What the server last said. Null before the first read completes.
  OrderTracking? get tracking => _tracking;

  ApiException? _error;

  /// Why the first read failed, if it did. A live map that cannot be opened is
  /// shown as an absent map, not as a broken order.
  ApiException? get error => _error;

  bool _isLoading = false;
  bool get isLoading => _isLoading;

  /// Whether the driver's position may be drawn at all.
  ///
  /// Both halves are required. The flag alone would draw a marker for an order
  /// whose driver has not reported yet; the position alone would keep drawing
  /// one after the delivery finished.
  bool get hasLivePosition =>
      (_tracking?.isTracking ?? false) && _tracking?.location != null;

  /// Whether the newest fix is old enough that its age must be shown instead of
  /// its position being implied to be current.
  bool get isStale => _tracking?.isStaleAt(_clock()) ?? true;

  /// How long ago the newest fix was taken. Null when there is no fix.
  Duration? get age => _tracking?.location?.ageAt(_clock());

  /// Whether this app is currently listening. Distinct from staleness: a socket
  /// that is down explains an age that is growing, and a customer deserves to
  /// know which of the two is happening.
  bool get isConnected => _realtime.isConnected;

  /// Opens the map for one order.
  ///
  /// The REST read and the socket subscription both happen, in that order and
  /// always both. The read gives the screen something to draw immediately -
  /// including, often, "not being delivered right now" - and the subscription is
  /// what keeps it true afterwards.
  Future<void> watch(String orderId) async {
    if (_orderId == orderId) return;
    await stop();

    _orderId = orderId;
    _tracking = null;
    _error = null;
    _isLoading = true;
    notifyListeners();

    _events = _realtime.events.listen(_onEvent);
    _connection = _realtime.connection.listen(_onConnectionChanged);
    await _realtime.watchOrder(orderId);
    await _refresh(orderId);
  }

  /// Closes it. Called when the screen is popped, and on sign-out.
  ///
  /// The room is left rather than merely ignored, so the server stops sending
  /// a position to a phone with nothing to show it on.
  Future<void> stop() async {
    final String? orderId = _orderId;
    _orderId = null;

    _tick?.cancel();
    _tick = null;
    _routePoll?.cancel();
    _routePoll = null;
    await _events?.cancel();
    _events = null;
    await _connection?.cancel();
    _connection = null;

    if (orderId != null) await _realtime.unwatchOrder(orderId);

    _tracking = null;
    _error = null;
    _isLoading = false;
    notifyListeners();
  }

  /// Re-reads the snapshot, for a pull-to-refresh.
  Future<void> refresh() async {
    final String? orderId = _orderId;
    if (orderId != null) await _refresh(orderId);
  }

  Future<void> _refresh(String orderId) async {
    try {
      final OrderTracking fresh = await _repository.forOrder(orderId);
      // The screen moved on while this was in flight.
      if (_orderId != orderId) return;

      _tracking = _merge(fresh);
      _error = null;
    } on ApiException catch (failure) {
      if (_orderId != orderId) return;
      // A refresh that fails leaves what is already on screen, with its age
      // still ticking up. Replacing a real last-known position with an error
      // would throw away the most useful thing the customer has.
      if (_tracking == null) _error = failure;
    } finally {
      if (_orderId == orderId) {
        _isLoading = false;
        _syncTicker();
        notifyListeners();
      }
    }
  }

  /// Reconciles a fresh snapshot with whatever the socket delivered meanwhile.
  ///
  /// The snapshot is authoritative about the window - `isTracking` and the
  /// driver's name - because that is a fact only the server holds. It is not
  /// automatically authoritative about the position: a read that was in flight
  /// while a newer fix arrived over the socket carries an older one, and
  /// letting it win would step the marker backwards.
  OrderTracking _merge(OrderTracking fresh) {
    final DriverLocation? held = _tracking?.location;
    final DriverLocation? arrived = fresh.location;

    if (!fresh.isTracking) return fresh;
    if (held == null || arrived == null) return fresh;

    return arrived.isOlderThan(held) ? fresh.copyWith(location: held) : fresh;
  }

  void _onEvent(RealtimeEvent event) {
    final String? orderId = _orderId;
    if (orderId == null) return;

    // The socket carries every order this client watches. One at a time is the
    // normal case today, but filtering on the payload rather than assuming it
    // is what keeps a second screen from writing into this one.
    if (event.payload['orderId'] != orderId) return;

    switch (event.name) {
      case RealtimeEvents.trackingStarted:
        _onTrackingStarted(event.payload);
      case RealtimeEvents.trackingStopped:
        _onTrackingStopped();
      case RealtimeEvents.driverLocationUpdated:
        _onLocation(event.payload);
      default:
        return;
    }

    _syncTicker();
    notifyListeners();
  }

  void _onTrackingStarted(Map<String, Object?> payload) {
    final OrderTracking current = _tracking ?? OrderTracking.idle(_orderId!);
    // No position is carried, and none is invented. The driver's first fix
    // arrives as its own event moments later; opening the map on the last known
    // position would park the marker at the branch.
    _tracking = current.copyWith(
      isTracking: true,
      driverName: payload['driverName'] as String?,
      clearLocation: true,
    );
  }

  void _onTrackingStopped() {
    final OrderTracking? current = _tracking;
    if (current == null) return;

    // The position goes with the flag. Keeping it would leave a marker on screen
    // for a driver who has gone home, and hiding it in the widget instead would
    // put the privacy rule somewhere a later redesign could drop.
    _tracking = current.copyWith(isTracking: false, clearLocation: true);
  }

  void _onLocation(Map<String, Object?> payload) {
    final Object? raw = payload['location'];
    if (raw is! Map<String, Object?>) return;

    final DriverLocation arrived;
    try {
      arrived = DriverLocation.fromJson(raw);
    } on ApiException {
      // A malformed event is one lost fix. The next one is fifteen seconds away
      // and the age on screen keeps climbing honestly in the meantime.
      return;
    }

    final OrderTracking current = _tracking ?? OrderTracking.idle(_orderId!);

    // The server does not publish to an order's room once the window has shut,
    // so a fix arriving is the window being open. Trusting it here is what lets
    // the map open on the first event rather than on the next poll.
    if (!current.isTracking) {
      _tracking = current.copyWith(isTracking: true, location: arrived);
      return;
    }

    final DriverLocation? held = current.location;
    // Older than what is already shown: a queue flushing behind a fresh fix.
    // Real readings, correctly timestamped, and still not where the driver is.
    if (held != null && arrived.isOlderThan(held)) return;

    _tracking = current.copyWith(location: arrived);
  }

  /// Re-reads the snapshot when the socket comes back.
  ///
  /// Everything that happened while the connection was down was published to a
  /// room this client was not in, and the server does not replay it. Without
  /// this, a customer who rode a lift would watch a marker that never moved
  /// again - and, worse, an order that finished during the outage would keep its
  /// map open.
  void _onConnectionChanged(bool connected) {
    final String? orderId = _orderId;
    if (orderId == null) return;

    if (connected) {
      unawaited(_realtime.watchOrder(orderId).then((_) => _refresh(orderId)));
    }
    notifyListeners();
  }

  /// Runs both timers exactly while there is a map on screen for them to serve.
  ///
  /// The fast one only redraws: it is what turns "منذ دقيقتين" into "منذ 3 دقائق"
  /// and what lets a fix cross into stale, both of which have to happen while
  /// nothing is arriving. The slow one re-reads the snapshot, which is the only
  /// way a new route and a new arrival time ever get here.
  void _syncTicker() {
    final bool needed = hasLivePosition;
    if (needed) {
      _tick ??= Timer.periodic(kTrackingTickInterval, (Timer _) {
        notifyListeners();
      });
      _routePoll ??= Timer.periodic(kRoutePollInterval, (Timer _) {
        final String? orderId = _orderId;
        if (orderId != null) unawaited(_refresh(orderId));
      });
    } else {
      _tick?.cancel();
      _tick = null;
      _routePoll?.cancel();
      _routePoll = null;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    _routePoll?.cancel();
    unawaited(_events?.cancel());
    unawaited(_connection?.cancel());
    super.dispose();
  }
}
