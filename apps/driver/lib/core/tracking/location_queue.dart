import 'dart:collection';
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../models/location_fix.dart';
import 'tracking_rules.dart';

/// The fixes a phone has taken but not yet managed to hand over.
///
/// Offline is the normal case on this job, not the exception: car parks, lifts,
/// the underpass on the ring road. So the queue is not an error path bolted on
/// afterwards, it is where every fix goes first, and uploading is what happens
/// to be draining it. A batch that fails goes back to the front with its
/// original timestamps intact - there is no clock in this class, and nothing
/// here ever writes a `recordedAt`.
///
/// It is bounded, because an unbounded one is a slow memory leak on the cheapest
/// handset in the fleet. When it overflows the *oldest* fixes go: the newest are
/// what a waiting customer needs, and a driver's route through a tunnel three
/// hours ago is of interest to nobody.
///
/// It survives an app kill. Android will happily stop a process mid-delivery to
/// reclaim memory, and a driver who has been riding for ten minutes through a
/// dead spot should not lose that trail because the launcher needed the RAM.
class LocationQueue {
  LocationQueue({
    SharedPreferences? preferences,
    int maximum = kLocationQueueMax,
  }) : _preferences = preferences,
       _maximum = maximum;

  /// Null in tests that do not care about survival across a restart. Everything
  /// else works identically; persistence is a side effect, never the source of
  /// truth, so the in-memory queue is what every read answers from.
  SharedPreferences? _preferences;

  final int _maximum;
  final Queue<LocationFix> _fixes = Queue<LocationFix>();

  /// Namespaced by order, so a queue left behind by one delivery can never be
  /// uploaded against the next one. The order is in the request path on the
  /// server, and posting a previous customer's route to a new customer's map is
  /// exactly the accident that key prevents.
  static String _keyFor(String orderId) => 'tracking.queue.$orderId';

  String? _orderId;

  int get length => _fixes.length;
  bool get isEmpty => _fixes.isEmpty;
  bool get isNotEmpty => _fixes.isNotEmpty;

  /// The newest fix accepted so far, which is what `shouldReportFix` compares
  /// against. Null once the queue has been drained, which is correct: after a
  /// successful upload the *server* holds the last position, and the next fix
  /// off the chip should go regardless.
  LocationFix? get newest => _fixes.isEmpty ? null : _fixes.last;

  /// Loads whatever the last run left behind for this order.
  ///
  /// Anything unreadable is dropped silently. A corrupt entry costs one
  /// breadcrumb; throwing here would cost the driver a working app on launch.
  Future<void> open(String orderId) async {
    _orderId = orderId;
    _fixes.clear();

    final SharedPreferences store = _preferences ??=
        await SharedPreferences.getInstance();
    final String? raw = store.getString(_keyFor(orderId));
    if (raw == null) return;

    final Object? decoded = _tryDecode(raw);
    if (decoded is! List<Object?>) return;

    for (final Object? entry in decoded) {
      final LocationFix? fix = LocationFix.tryFromJson(entry);
      if (fix != null) _fixes.add(fix);
    }
    _trim();
  }

  static Object? _tryDecode(String raw) {
    try {
      return jsonDecode(raw);
    } on FormatException {
      return null;
    }
  }

  /// Adds a fix, evicting the oldest if that puts the queue over its bound.
  Future<void> add(LocationFix fix) async {
    _fixes.addLast(fix);
    _trim();
    await _persist();
  }

  /// The next chunk to upload, oldest first, without removing it.
  ///
  /// Taken rather than removed because the upload may fail, and a fix that was
  /// deleted on the optimistic assumption it would land is a hole in the trail
  /// that nothing can fill afterwards.
  List<LocationFix> peekBatch([int maximum = kLocationBatchMax]) =>
      _fixes.take(maximum).toList(growable: false);

  /// Drops the fixes an upload confirmed, and only those.
  ///
  /// Counted from the front rather than matched by value, because the queue is
  /// append-only at the back: whatever arrived from the chip while the request
  /// was in flight is behind the batch and must survive.
  Future<void> commit(int count) async {
    for (int i = 0; i < count && _fixes.isNotEmpty; i++) {
      _fixes.removeFirst();
    }
    await _persist();
  }

  /// Forgets this order's trail entirely, on disk as well as in memory.
  ///
  /// Called when the tracking window closes. A delivered order's breadcrumbs
  /// have no further use on the handset, and leaving them there would mean a
  /// phone quietly holding a record of where its owner was last Tuesday.
  Future<void> clear() async {
    _fixes.clear();
    final String? orderId = _orderId;
    if (orderId == null) return;
    final SharedPreferences store = _preferences ??=
        await SharedPreferences.getInstance();
    await store.remove(_keyFor(orderId));
  }

  void _trim() {
    while (_fixes.length > _maximum) {
      _fixes.removeFirst();
    }
  }

  Future<void> _persist() async {
    final String? orderId = _orderId;
    if (orderId == null) return;

    final SharedPreferences store = _preferences ??=
        await SharedPreferences.getInstance();
    await store.setString(
      _keyFor(orderId),
      jsonEncode(
        _fixes.map((LocationFix fix) => fix.toJson()).toList(growable: false),
      ),
    );
  }
}
