import '../core/api/api_client.dart';
import '../models/driver_profile.dart';
import '../models/earnings.dart';
import '../models/enums.dart';
import '../models/json.dart';

/// The driver's own identity, shift and earnings.
///
/// Every method here addresses `/driver/me` or `/driver/earnings`. None of them
/// takes an id, and there is no overload that does: which driver is being asked
/// about is decided by the session on the server, so the question "show me
/// someone else's shift" cannot be phrased from this app.
class DriverRepository {
  const DriverRepository(this._api);

  final ApiClient _api;

  Future<DriverProfile> profile() async =>
      DriverProfile.fromJson(asObject(await _api.get('/driver/me')));

  /// Starts or ends a shift.
  ///
  /// Sends `{ action }`, never `{ availability }`. The distinction is the whole
  /// design: a phone in a pocket is the least trustworthy report of where a
  /// driver actually is, so it is allowed to ask for a change and never to
  /// assert one. What comes back is whatever state the server decided, including
  /// the case where it decided nothing changed.
  Future<DriverProfile> changeShift(DriverShiftAction action) async =>
      DriverProfile.fromJson(
        asObject(
          await _api.patch(
            '/driver/me/availability',
            body: <String, String>{'action': action.wire},
          ),
        ),
      );

  /// "Still here."
  ///
  /// Writes `lastActiveAt` on the server and nothing else - it cannot change
  /// availability, and that restraint is the point. A missed heartbeat, or ten,
  /// costs a driver nothing but a "last seen" that has gone stale on a
  /// dispatcher's screen. Losing signal is not going off shift.
  ///
  /// It answers the whole profile, so the app reconciles a state an
  /// administrator changed while the screen was idle in a request it was already
  /// making.
  Future<DriverProfile> heartbeat() async =>
      DriverProfile.fromJson(asObject(await _api.post('/driver/me/heartbeat')));

  /// Fees earned and cash held, aggregated in SQL over delivered orders.
  ///
  /// [from] and [to] are sent as UTC instants because that is what the server
  /// reads. The screen asking for "today" is responsible for deciding when
  /// today started in Riyadh.
  Future<DriverEarnings> earnings({DateTime? from, DateTime? to}) async =>
      DriverEarnings.fromJson(
        asObject(
          await _api.get(
            '/driver/earnings',
            query: <String, String>{
              if (from != null) 'from': from.toUtc().toIso8601String(),
              if (to != null) 'to': to.toUtc().toIso8601String(),
            },
          ),
        ),
      );
}
