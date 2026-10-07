/// Build-time configuration.
///
/// Read through `--dart-define`, never from a bundled `.env` file: anything
/// shipped inside the APK is readable by anyone who unzips it, so this holds
/// only values that are already public (the address of the API) and nothing
/// that would be a secret if printed. The payment provider's *publishable* key
/// arrives from the server per intent for the same reason - it is scoped and
/// rotatable, and this app never sees a secret key.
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
  /// body. The server names `mobile` explicitly for exactly this app; a client
  /// without a cookie jar would otherwise be handed an httpOnly cookie it can
  /// never read and could never refresh a session.
  static const String clientName = 'mobile';

  static const Duration requestTimeout = Duration(seconds: 20);

  /// Where 3-D Secure returns the customer. A custom scheme rather than an
  /// https link: this has to reopen *this* app, and the payment result is read
  /// from the server afterwards regardless of what the browser appended.
  static const String paymentReturnUrl = String.fromEnvironment(
    'PAYMENT_RETURN_URL',
    defaultValue: 'jackmarket://payment/return',
  );

  static bool get isConfigured => apiUrl.isNotEmpty;
}
