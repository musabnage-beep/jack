import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/tracking/location_queue.dart';
import '../core/tracking/location_source.dart';
import '../core/tracking/tracking_rules.dart';
import '../data/tracking_repository.dart';
import '../models/location_fix.dart';
import '../models/order.dart';

/// What the app is actually doing about the driver's position.
///
/// The states exist so that the screen never has to guess, and in particular so
/// that [blocked] can never be drawn as [live]. An app that says "العميل يتابعك"
/// while Android is refusing it location has told the driver a lie they cannot
/// detect and the customer a lie they will act on.
enum TrackingPhase {
  /// No order in its window. Nothing is being sampled, and that is correct.
  off,

  /// Permission has been asked for and the first fix has not arrived yet.
  starting,

  /// Fixes are being taken. They may be queuing rather than uploading - see
  /// [TrackingController.pending] - but the phone is producing real positions.
  live,

  /// The phone cannot produce positions, and the driver has to be told why.
  blocked,
}

/// Live driver location, from the chip to the wire.
///
/// The whole feature's honesty lives in this class, so it is worth being precise
/// about what it will and will not do.
///
/// It samples **only** inside the order's tracking window. [syncWith] is the one
/// entry point, it is driven by the order's status as the server reports it, and
/// it stops as readily as it starts: delivered, failed, cancelled, handed to
/// another driver, or simply no longer the order in hand, and the stream closes.
/// There is no "start tracking" the driver can press and no state this class can
/// enter on its own.
///
/// It **never invents a position**. Every fix here came off the chip with the
/// chip's own timestamp. Nothing interpolates between two fixes, nothing
/// restamps a queued one as current, and a phone that cannot see the sky
/// produces [TrackingPhase.blocked] rather than a plausible-looking coordinate.
///
/// Losing the network is not losing the trail. Fixes go into a bounded queue
/// that survives an app kill, keep their original instants, and are handed over
/// in batches when signal returns. The server sorts them by when they were
/// taken, so arriving four minutes late and out of order is ordinary rather than
/// exceptional.
class TrackingController extends ChangeNotifier {
  TrackingController({
    required LocationSource location,
    required TrackingRepository tracking,
    LocationQueue? queue,
  }) : _location = location,
       _tracking = tracking,
       _queue = queue ?? LocationQueue();

  final LocationSource _location;
  final TrackingRepository _tracking;
  final LocationQueue _queue;

  TrackingPhase _phase = TrackingPhase.off;
  TrackingPhase get phase => _phase;

  LocationBlock? _block;

  /// Why the phone is not producing positions, when it is not. Null whenever
  /// [phase] is anything but [TrackingPhase.blocked].
  LocationBlock? get block => _block;

  String? _orderId;

  /// The order whose window is open, if any. Null means nothing is sampled.
  String? get orderId => _orderId;

  LocationFix? _latest;

  /// The most recent fix the chip produced, for showing the driver what is
  /// being sent. Not a position anyone else reads - the server's copy is.
  LocationFix? get latest => _latest;

  /// Fixes taken but not yet handed over. Non-zero means a dead spot, not a bug,
  /// and the screen says so in those terms.
  int get pending => _queue.length;

  /// True while background access is missing but foreground access is held.
  ///
  /// Tracking genuinely works in this state, right up until the driver locks
  /// their phone, which they are about to do. Distinct from [block] because it
  /// is a warning on a working screen rather than a failure.
  bool _foregroundOnly = false;
  bool get isForegroundOnly => _foregroundOnly;

  StreamSubscription<LocationFix>? _fixes;
  Timer? _retry;
  bool _uploading = false;

  /// Guards against two [syncWith] calls racing each other through `start`,
  /// which the thirty-second order poll landing next to a manual refresh would
  /// otherwise do routinely.
  Future<void>? _transition;

  /// Opens or closes the window to match the order the driver is carrying.
  ///
  /// Driven by the order list, so the status this reacts to is always the
  /// server's. A null [order], an order in the wrong status, and an order that
  /// has been handed to somebody else all mean the same thing here: stop.
  Future<void> syncWith(Order? order) {
    final bool shouldTrack = order != null && order.status.isTracked;

    if (!shouldTrack) {
      return _orderId == null ? Future<void>.value() : _serialise(_stop);
    }
    if (_orderId == order.id) {
      // Already running for this order. A repeated poll must not restart the
      // stream, which would re-ask for permission and drop the queue's cursor.
      return Future<void>.value();
    }
    return _serialise(() => _start(order.id));
  }

  /// Asks again for whatever permission was refused.
  ///
  /// Wired to a button the driver presses, never called on a timer: Android
  /// shows the dialog once and a loop that re-requests it produces nothing but
  /// a phone that cannot be used.
  Future<void> retryPermission() async {
    final String? orderId = _orderId;
    if (orderId == null) return;
    await _serialise(() async {
      await _stopStream();
      await _start(orderId);
    });
  }

  /// Opens the OS settings page, the only route out of a permanent refusal.
  Future<void> openSettings() => _location.openSettings();

  /// Ends everything on sign-out.
  ///
  /// Keeps the queue on disk rather than clearing it. If this is a token
  /// expiry rather than a real sign-out, the trail collected in the last dead
  /// spot is still owed to the customer and is still valid when the driver
  /// signs back in.
  Future<void> reset() => _serialise(() => _stop(discard: false));

  /* -------------------------------- lifecycle ------------------------------- */

  Future<void> _start(String orderId) async {
    await _stopStream();

    _orderId = orderId;
    _phase = TrackingPhase.starting;
    _block = null;
    notifyListeners();

    // Whatever the last run left behind for this order, before a single new fix
    // is taken. An app that was killed mid-delivery owes the customer those, and
    // the trail resumes from where it stopped rather than starting again.
    await _queue.open(orderId);
    _lastKept = _queue.newest;

    final LocationAccess access = await _location.request();
    if (access is LocationBlocked) {
      _phase = TrackingPhase.blocked;
      _block = access.reason;
      notifyListeners();
      return;
    }

    final bool inBackground = (access as LocationGranted).inBackground;
    _foregroundOnly = !inBackground;

    _fixes = _location
        .watch(withBackgroundService: inBackground)
        .listen(_onFix, onError: _onStreamError);

    // A retry loop for the queue, separate from the fixes themselves. Without
    // it, a driver who reconnects while sitting still - waiting at the gate of
    // a compound, which is exactly when it happens - would hold their backlog
    // until they moved again.
    _retry = Timer.periodic(
      kLocationHeartbeatInterval,
      (Timer _) => unawaited(_flush()),
    );

    // Anything already on disk goes now, rather than waiting for the first new
    // fix to push it.
    unawaited(_flush());
    notifyListeners();
  }

  Future<void> _stop({bool discard = true}) async {
    await _stopStream();

    // One last attempt to hand over what is left, before the trail is dropped.
    // A delivery that ended in a basement car park still has the last two
    // minutes of its route sitting on the handset.
    if (_orderId != null && _queue.isNotEmpty) await _flush();
    if (discard) await _queue.clear();

    _orderId = null;
    _latest = null;
    _phase = TrackingPhase.off;
    _block = null;
    _foregroundOnly = false;
    notifyListeners();
  }

  Future<void> _stopStream() async {
    _retry?.cancel();
    _retry = null;
    await _fixes?.cancel();
    _fixes = null;
  }

  /* ---------------------------------- fixes --------------------------------- */

  Future<void> _onFix(LocationFix fix) async {
    _latest = fix;
    if (_phase != TrackingPhase.live) {
      _phase = TrackingPhase.live;
      _block = null;
    }

    // Compared against the last fix *kept*, not the last one uploaded, so that a
    // driver riding through a long dead spot still lays down a trail at the
    // sampled distance instead of one fix per reconnection.
    if (!shouldReportFix(last: _lastKept, next: fix)) {
      notifyListeners();
      return;
    }

    _lastKept = fix;
    await _queue.add(fix);
    notifyListeners();
    await _flush();
  }

  /// The newest fix accepted, surviving the queue being drained.
  ///
  /// Without it, every successful upload would empty the queue and make the next
  /// fix look like the first of the delivery, which [shouldReportFix] always
  /// sends - turning a fifty-metre rule into no rule at all.
  LocationFix? _lastKept;

  void _onStreamError(Object error) {
    // The platform stopped delivering. Most often this is location services
    // being switched off mid-delivery, which the driver can fix and must
    // therefore be told about - in no case is it a reason to keep claiming the
    // customer can see them.
    _phase = TrackingPhase.blocked;
    _block = LocationBlock.unavailable;
    notifyListeners();
    unawaited(_reclassifyBlock());
  }

  Future<void> _reclassifyBlock() async {
    final LocationAccess access = await _location.check();
    if (access is LocationBlocked && _phase == TrackingPhase.blocked) {
      _block = access.reason;
      notifyListeners();
    }
  }

  /* --------------------------------- uploads -------------------------------- */

  /// Hands over as much of the queue as the batch limit allows.
  ///
  /// One flush at a time. Two in flight would both read the same head of the
  /// queue and upload it twice - harmless on the server, which keys the trail on
  /// the instant, but it would then commit twice and delete fixes that were
  /// never sent.
  Future<void> _flush() async {
    if (_uploading) return;
    final String? orderId = _orderId;
    if (orderId == null || _queue.isEmpty) return;

    _uploading = true;
    try {
      while (_queue.isNotEmpty) {
        final List<LocationFix> batch = _queue.peekBatch();
        final LocationUploadResult result = await _tracking.report(
          orderId,
          batch,
        );

        // The window closed while this was in flight - delivered from the
        // branch, cancelled, taken off the driver. The server's word ends it,
        // and the app does not wait for the next order poll to agree.
        if (!result.trackingActive) {
          unawaited(_serialise(_stop));
          return;
        }

        // The whole batch is committed, not `result.accepted`. A fix the server
        // discarded as older than what it holds has been *answered*; keeping it
        // to try again would mean re-sending it forever.
        await _queue.commit(batch.length);
      }
    } on ApiException catch (error) {
      // A dead spot is the normal case, not a failure: the fixes stay queued,
      // with their own timestamps, and the retry timer will offer them again.
      // Anything else is left queued too - the queue is bounded, so the cost of
      // being wrong about an error being temporary is capped at 600 fixes.
      if (error.requiresReauth) {
        // The session is the problem. The API client is already rotating or has
        // already given up, and hammering the endpoint would only spend the
        // refresh token faster.
        _retry?.cancel();
        _retry = null;
      }
    } finally {
      _uploading = false;
      notifyListeners();
    }
  }

  /// Runs lifecycle changes one at a time, in the order they were asked for.
  Future<void> _serialise(Future<void> Function() action) {
    final Future<void> next = (_transition ?? Future<void>.value()).then(
      (_) => action(),
    );
    _transition = next.catchError((Object _) {});
    return next;
  }

  @override
  void dispose() {
    _retry?.cancel();
    unawaited(_fixes?.cancel());
    super.dispose();
  }
}
