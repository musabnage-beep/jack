/// Fixtures for the tracking tests.
///
/// A fix is built from one number a reader can hold in their head - how many
/// seconds into the delivery it was taken - because every rule under test is
/// about *when* a reading happened rather than where. The coordinates move too,
/// so that a test can tell two fixes apart on the map as well as on the clock,
/// but nothing asserts on them.
library;

import 'dart:async';

import 'package:jack_customer/core/realtime/realtime_client.dart';

const double baseLatitude = 24.7136;
const double baseLongitude = 46.6753;

/// The moment the driver left the branch.
///
/// Fixed rather than relative to `DateTime.now()`: the controller is given its
/// clock, so pinning both ends keeps every age in these tests exact and keeps
/// them reading the same on any date.
final DateTime trackingAnchor = DateTime.utc(2026, 3, 14, 9, 30);

DateTime at(int second) => trackingAnchor.add(Duration(seconds: second));

/// One `DriverLocationDto`, as the server sends it.
Map<String, Object?> locationJson({
  int atSecond = 0,
  double? heading,
  double? speed,
}) => <String, Object?>{
  // Nudged north with the clock so two fixes are never the same point. A test
  // that could not tell them apart could not tell a marker that moved back down
  // the street from one that did not move at all.
  'latitude': baseLatitude + atSecond * 0.0001,
  'longitude': baseLongitude,
  'heading': heading,
  'speed': speed,
  'recordedAt': at(atSecond).toIso8601String(),
};

/// The customer's door: a few hundred metres north-east of the branch, and a
/// real point inside the service area.
const double doorLatitude = 24.72;
const double doorLongitude = 46.68;

Map<String, Object?> coordinatesJson({
  double latitude = doorLatitude,
  double longitude = doorLongitude,
}) => <String, Object?>{'latitude': latitude, 'longitude': longitude};

/// One priced `RouteResult`.
///
/// [computedAtSecond] is the lever every freshness test pulls: a route is a
/// measurement with a time on it, and the arrival time shown from it is this
/// figure minus however long ago it was taken.
Map<String, Object?> routeJson({
  int distanceMeters = 4000,
  int durationSeconds = 600,
  int computedAtSecond = 0,
  List<Map<String, Object?>>? points,
}) => <String, Object?>{
  'available': true,
  'route': <String, Object?>{
    'distanceMeters': distanceMeters,
    'durationSeconds': durationSeconds,
    'points':
        points ??
        <Map<String, Object?>>[
          coordinatesJson(latitude: baseLatitude, longitude: baseLongitude),
          coordinatesJson(),
        ],
    'computedAt': at(computedAtSecond).toIso8601String(),
    'originRecordedAt': at(computedAtSecond).toIso8601String(),
  },
};

/// The other half of the union: no route, and the server's reason why.
Map<String, Object?> routeUnavailableJson(String reason) => <String, Object?>{
  'available': false,
  'reason': reason,
};

/// One `OrderTrackingDto`.
///
/// [fixAtSecond] null means the window is open and nothing has been reported
/// yet, which is a real state and not a missing fixture: it is what a customer
/// sees in the seconds between the order leaving the branch and the driver's
/// phone producing its first reading.
///
/// [destination] and [route] default to absent, which is also a real reply - a
/// pickup order has no door to drive to - so a test that cares about either has
/// to say so.
Map<String, Object?> trackingJson({
  String orderId = 'ord_1',
  bool isTracking = true,
  String? driverName = 'محمد',
  int? fixAtSecond = 0,
  int staleAfterMs = 90000,
  Map<String, Object?>? destination,
  Map<String, Object?>? route,
}) => <String, Object?>{
  'orderId': orderId,
  'isTracking': isTracking,
  'driverName': driverName,
  'location': fixAtSecond == null ? null : locationJson(atSecond: fixAtSecond),
  'destination': destination,
  'route': route,
  'staleAfterMs': staleAfterMs,
};

/// A `RealtimeClient` with no socket behind it.
///
/// The interesting behaviour on this side of the wire - what happens when an old
/// fix arrives after a new one, what happens when the window closes, what
/// happens when the connection comes back - has nothing to do with transport. A
/// test that needed a real socket would need a real server to prove none of it.
class FakeRealtimeClient implements RealtimeClient {
  final StreamController<RealtimeEvent> _events =
      StreamController<RealtimeEvent>.broadcast();
  final StreamController<bool> _connection = StreamController<bool>.broadcast();

  /// Every room ever asked for, in order, so a test can assert that a
  /// reconnection asked again rather than assuming it did.
  final List<String> watched = <String>[];
  final List<String> unwatched = <String>[];

  bool connected = true;

  @override
  Stream<RealtimeEvent> get events => _events.stream;

  @override
  Stream<bool> get connection => _connection.stream;

  @override
  bool get isConnected => connected;

  @override
  Future<void> connect() async => connected = true;

  @override
  Future<void> disconnect() async => connected = false;

  @override
  Future<bool> watchOrder(String orderId) async {
    watched.add(orderId);
    return connected;
  }

  @override
  Future<void> unwatchOrder(String orderId) async => unwatched.add(orderId);

  Future<void> emit(String name, Map<String, Object?> payload) async {
    _events.add(RealtimeEvent(name, payload));
    await settle();
  }

  Future<void> drop() async {
    connected = false;
    _connection.add(false);
    await settle();
  }

  Future<void> restore() async {
    connected = true;
    _connection.add(true);
    await settle();
  }

  Future<void> close() async {
    await _events.close();
    await _connection.close();
  }
}

/// Lets a chain of awaits behind an event finish before the test looks.
///
/// Microtasks rather than `Future.delayed(Duration.zero)`, which is a timer: in
/// a widget test the clock is fake and nobody winds it on, so a zero-second
/// timer never fires and the test hangs until the framework times it out.
Future<void> settle() async {
  for (int turn = 0; turn < 16; turn++) {
    await Future<void>.microtask(() {});
  }
}
