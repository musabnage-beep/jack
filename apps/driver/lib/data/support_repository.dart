import '../core/api/api_client.dart';
import '../models/json.dart';
import '../models/support_channels.dart';

/// The configured support channels, fetched and never guessed.
///
/// Unauthenticated, matching the route. The worst moment to need the support
/// number is the moment the session is the problem, and an endpoint that
/// required a valid token to tell a driver how to reach the company they work
/// for would fail exactly then.
class SupportRepository {
  const SupportRepository(this._api);

  final ApiClient _api;

  Future<SupportChannels> channels() async => SupportChannels.fromJson(
    asObject(await _api.get('/settings/support', authenticated: false)),
  );
}
