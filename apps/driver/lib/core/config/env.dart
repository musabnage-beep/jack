/// Build-time configuration.
///
/// Read through `--dart-define`, never from a bundled `.env` file: anything
/// shipped inside the APK is readable by anyone who unzips it, so this holds
/// only values that are already public (the address of the API) and nothing that
/// would be a secret if printed.
///
///   flutter run --dart-define=API_URL=http://10.0.2.2:4000/api/v1
library;

abstract final class Env {
  /// Include the version prefix. This is a base URL, not a host.
  ///
  /// The default targets the Android emulator, where `10.0.2.2` is the host
  /// machine's loopback - `localhost` inside the emulator is the emulator.
  static const String apiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'http://10.0.2.2:4000/api/v1',
  );

  /// Identifies this client to the API so the refresh token comes back in the
  /// body. The server names `mobile` explicitly for native clients; a client
  /// without a cookie jar would otherwise be handed an httpOnly cookie it can
  /// never read, and could never refresh a session.
  static const String clientName = 'mobile';

  static const Duration requestTimeout = Duration(seconds: 20);

  /// How often the app tells the server it is still there.
  ///
  /// Mirrors `DRIVER_HEARTBEAT_INTERVAL_MS` in `@jack/contracts`. The server
  /// treats a driver as stale after four missed beats, and stale is advisory -
  /// it greys nobody out and ends nobody's shift.
  static const Duration heartbeatInterval = Duration(minutes: 3);

  /// How often the active-orders list re-reads itself while a driver is on
  /// shift. Short enough that a new assignment appears without a pull, long
  /// enough that it is not a battery complaint.
  static const Duration ordersPollInterval = Duration(seconds: 30);

  /// The published privacy policy, which the API serves at `/legal/privacy`.
  ///
  /// Derived from [apiUrl] rather than taking a define of its own, because a
  /// separate value could drift - and the way it would drift is a staging build
  /// linking a driver to the live document, or, after a domain change, to
  /// nothing at all. The driver app is where this page matters most: it is the
  /// one that reads location in the background.
  static String get privacyPolicyUrl => '${_origin()}/legal/privacy';

  /// [apiUrl] without its version prefix.
  ///
  /// The prefix is stripped as a suffix rather than reparsed, so a deployment
  /// served under a path - `https://host/jack/api/v1` - keeps that path;
  /// `Uri.origin` would discard it and 404. The fallback covers an `API_URL`
  /// that ignores the shape documented above: it is a build-time string from
  /// outside this code, and a malformed one should cost a wrong link rather
  /// than an exception on a screen that has nothing to do with it.
  static String _origin() {
    const String prefix = '/api/v1';
    if (apiUrl.endsWith(prefix)) {
      return apiUrl.substring(0, apiUrl.length - prefix.length);
    }
    return Uri.parse(apiUrl).origin;
  }

  static bool get isConfigured => apiUrl.isNotEmpty;
}
