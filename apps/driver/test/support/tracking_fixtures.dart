/// Fixtures for the location tests.
///
/// A fix is built from two numbers a reader can hold in their head - how many
/// seconds into the delivery it was taken, and how many metres up the road the
/// driver had got - rather than from raw coordinates. The rules under test are
/// "fifty metres" and "sixty seconds", so a test that spells its inputs as
/// `0.000539` degrees would be checking arithmetic nobody can verify by eye.
library;

import 'package:jack_driver/models/location_fix.dart';

/// A point in الرياض, matching the address fixture. Nothing depends on where it
/// is; it is a real place so that a failure reads as a map and not as a grid.
const double baseLatitude = 24.7136;
const double baseLongitude = 46.6753;

/// The start of the delivery. Fixed rather than relative to `DateTime.now()`:
/// nothing in the app validates a fix against the wall clock - the server does
/// that on arrival - so pinning it keeps these tests reading the same on any
/// date.
final DateTime trackingAnchor = DateTime.utc(2026, 3, 14, 9, 30);

/// Latitude [metres] due north of [baseLatitude]. One degree of latitude is
/// 111,320 m everywhere, which is what makes north the honest axis to move on.
double north(double metres) => baseLatitude + metres / 111320;

/// One reading off a fake chip.
LocationFix fixture({
  int atSecond = 0,
  double metresNorth = 0,
  double? accuracy,
  double? speed,
  double? heading,
}) => LocationFix(
  latitude: north(metresNorth),
  longitude: baseLongitude,
  recordedAt: trackingAnchor.add(Duration(seconds: atSecond)),
  accuracy: accuracy,
  speed: speed,
  heading: heading,
);

/// Lets the microtask and event queues drain.
///
/// The controller reacts to a fix asynchronously - queue, then persist, then
/// upload - and `Stream.listen` does not hand back a future to await. Several
/// turns rather than one because those steps chain.
Future<void> settle() async {
  for (int turn = 0; turn < 16; turn++) {
    await Future<void>.delayed(Duration.zero);
  }
}
