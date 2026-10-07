/// The server's tracking rules, transcribed.
///
/// Mirrors `tracking-rules.ts` in `@jack/contracts`. These numbers are copied
/// rather than fetched because a phone in a basement still has to decide whether
/// this fix is worth a radio, and a rule it has to ask permission for is a rule
/// it cannot apply when it matters.
///
/// Every one of them is a sampling decision made *before* an upload. None of
/// them is a permission: the server re-checks the window, the ownership and the
/// timestamps on arrival, and its answer is the only one that writes anything.
library;

import 'dart:math' as math;

import '../../models/enums.dart';
import '../../models/location_fix.dart';

/// How often the phone takes a fix, and how far it must have moved before that
/// fix is worth sending.
///
/// Both, not either. The interval alone would upload the same coordinate two
/// hundred times while a driver waits at a level crossing; the distance alone
/// would go silent in a traffic jam, and silence is indistinguishable from a
/// dead phone on a dispatcher's screen.
const Duration kLocationSampleInterval = Duration(seconds: 15);
const double kLocationDistanceThresholdMeters = 50;

/// The heartbeat floor. A driver sitting still still reports this often, so
/// "not moving" and "not reporting" never look the same to anyone watching.
const Duration kLocationHeartbeatInterval = Duration(seconds: 60);

/// How long a fix stays believable before a screen must show its age instead of
/// implying it is current.
const Duration kLocationStaleAfter = Duration(seconds: 90);

/// The cap on the queue a phone with no signal builds up. Past it the *oldest*
/// entries go: the newest are what a waiting customer needs, and a driver's
/// route through a tunnel three hours ago is of interest to nobody.
const int kLocationQueueMax = 600;

/// The most fixes one upload may carry, so a flushed queue arrives in chunks
/// the server can accept or reject whole.
const int kLocationBatchMax = 100;

/// The window during which a driver's position is anybody's business.
///
/// A whitelist, never "not finished". `delivery_failed` is not terminal - the
/// branch may retry it - and a customer whose delivery failed must still stop
/// seeing the driver, so the distinction is the whole privacy guarantee.
extension TrackingWindow on OrderStatus {
  bool get isTracked =>
      this == OrderStatus.outForDelivery || this == OrderStatus.arrived;
}

/// The same haversine the server uses to decide delivery coverage.
///
/// Cheap enough to run on a phone that is deciding whether to open a radio,
/// which is the only thing it is used for here.
int distanceMeters(
  double fromLatitude,
  double fromLongitude,
  double toLatitude,
  double toLongitude,
) {
  const double earthRadiusMeters = 6371000;
  double toRadians(double degrees) => degrees * math.pi / 180;

  final double dLat = toRadians(toLatitude - fromLatitude);
  final double dLon = toRadians(toLongitude - fromLongitude);
  final double lat1 = toRadians(fromLatitude);
  final double lat2 = toRadians(toLatitude);

  final double a =
      math.pow(math.sin(dLat / 2), 2) +
      math.pow(math.sin(dLon / 2), 2) * math.cos(lat1) * math.cos(lat2);

  return (2 * earthRadiusMeters * math.asin(math.sqrt(a))).round();
}

/// Whether a new fix is worth spending a radio on.
///
/// Mirrors `shouldReportFix`. The first fix of a delivery always goes: a driver
/// who has not reported at all is the one case where the customer has nothing
/// whatsoever to look at.
bool shouldReportFix({
  required LocationFix? last,
  required LocationFix next,
  double distanceThresholdMeters = kLocationDistanceThresholdMeters,
  Duration heartbeatInterval = kLocationHeartbeatInterval,
}) {
  if (last == null) return true;

  final Duration elapsed = next.recordedAt.difference(last.recordedAt);
  if (elapsed >= heartbeatInterval) return true;

  return distanceMeters(
        last.latitude,
        last.longitude,
        next.latitude,
        next.longitude,
      ) >=
      distanceThresholdMeters;
}
