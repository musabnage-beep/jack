import '../core/api/api_client.dart';
import '../models/json.dart';
import '../models/tracking.dart';

/// Reading where the driver is.
///
/// One method, and it takes no customer id. Which customer this is comes from
/// the session, and the server checks the order belongs to them before it
/// answers - so "show me somebody else's driver" is not a request this app is
/// able to phrase.
///
/// This is the read a screen does when it opens and again when a socket
/// reconnects. The live updates arrive over the socket in between, in the same
/// shape, so the screen redraws rather than flickering between two renderings of
/// the same fact.
class TrackingRepository {
  const TrackingRepository(this._api);

  final ApiClient _api;

  Future<OrderTracking> forOrder(String orderId) async =>
      OrderTracking.fromJson(
        asObject(await _api.get('/orders/$orderId/tracking')),
      );
}
