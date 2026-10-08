import '../core/api/api_client.dart';
import '../models/delivery_route.dart';
import '../models/json.dart';
import '../models/location_fix.dart';

/// What the server made of an upload.
///
/// [accepted] is routinely fewer than the fixes sent, and that is not an error:
/// some will have been older than the position already on file - a queue
/// flushing behind a fix taken on the pavement outside - and dropping those is
/// the server's stale-packet guard doing its job. Nothing about it is shown to
/// the driver. It exists so the app knows the batch landed and may let it go.
///
/// [trackingActive] is the important one. It is the server's word on whether the
/// window is still open, and the app obeys it: a `false` means switch the GPS
/// off, whatever this phone last heard about the order's status.
class LocationUploadResult {
  const LocationUploadResult({
    required this.accepted,
    required this.discarded,
    required this.trackingActive,
  });

  final int accepted;
  final int discarded;
  final bool trackingActive;

  factory LocationUploadResult.fromJson(Map<String, Object?> json) =>
      LocationUploadResult(
        accepted: json.integerOr('accepted', 0),
        discarded: json.integerOr('discarded', 0),
        // Defaults to true, so that a reply this app cannot read never silently
        // switches tracking off mid-delivery. The window closes on the server's
        // explicit word, not on a parse failure.
        trackingActive: json.boolean('trackingActive', fallback: true),
      );
}

/// Handing fixes to the server, and asking it what the drive looks like.
///
/// Neither method takes a driver id. Which driver this is comes from the session,
/// exactly as it does for every other driver endpoint, so "report someone else's
/// position" is not a request this app is able to phrase.
///
/// There is no `Idempotency-Key` here on purpose. The server keys the trail on
/// (delivery, instant) and skips duplicates, so re-sending a batch whose
/// response was lost writes the same trail rather than a second copy of it -
/// which makes retrying the safe default rather than something to be careful
/// about.
class TrackingRepository {
  const TrackingRepository(this._api);

  final ApiClient _api;

  Future<LocationUploadResult> report(
    String orderId,
    List<LocationFix> fixes,
  ) async => LocationUploadResult.fromJson(
    asObject(
      await _api.post(
        '/driver/orders/$orderId/location',
        body: <String, Object?>{
          'fixes': fixes
              .map((LocationFix fix) => fix.toJson())
              .toList(growable: false),
        },
      ),
    ),
  );

  /// Where the order is going, and what the server priced the drive at.
  ///
  /// The same `GET /orders/:id/tracking` the customer and both dashboards read.
  /// There is no driver-shaped variant of it: the audience check on the server
  /// already admits the driver carrying the order, so one endpoint and one
  /// definition of who may watch serve all four clients. A separate driver route
  /// would be a second place for the answer to drift.
  ///
  /// This is a *read*, not the source of the driver's own position. The phone has
  /// a fresher fix than the server's copy of it, and the map uses that; what only
  /// the server knows is the validated destination and the provider's route.
  Future<RouteOutcome> routeFor(String orderId) async =>
      readRoute(asObject(await _api.get('/orders/$orderId/tracking')));
}
