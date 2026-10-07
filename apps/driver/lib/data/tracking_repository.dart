import '../core/api/api_client.dart';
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

/// Handing fixes to the server.
///
/// One method, and it takes no driver id. Which driver this is comes from the
/// session, exactly as it does for every other driver endpoint, so "report
/// someone else's position" is not a request this app is able to phrase.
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
}
