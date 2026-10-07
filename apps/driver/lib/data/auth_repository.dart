import '../core/api/api_client.dart';
import '../core/api/api_exception.dart';
import '../core/auth/token_store.dart';
import '../models/auth_user.dart';
import '../models/json.dart';

/// Signing in, and signing out.
///
/// There is no password anywhere in this file. A driver signs in with the phone
/// number already on their courier record, through the same OTP endpoints the
/// customer app uses - `assertOtpEligible` on the server admits `customer` and
/// `driver` and refuses staff, so this is the existing infrastructure and not a
/// second one.
///
/// Nothing here fakes a code, short-circuits a check, or accepts a fixed
/// development OTP. The server hashes every code it issues, spends it once, and
/// counts the attempts; the app's only job is to carry six digits to it.
class AuthRepository {
  const AuthRepository(this._api);

  final ApiClient _api;

  /// Asks for a code.
  ///
  /// Returns when the code expires, so the OTP screen can run a countdown
  /// against the server's clock rather than starting its own the moment the
  /// button was pressed.
  ///
  /// `purpose` is `login` and only `login`. The server will not mint a driver
  /// account for an unknown number - auto-registration is `customer`-only, by
  /// design, because otherwise anyone with a phone could join the dispatch pool.
  Future<DateTime> requestOtp(String phone) async {
    final Map<String, Object?> body = asObject(
      await _api.post(
        '/auth/otp/request',
        authenticated: false,
        body: <String, String>{'phone': phone, 'purpose': 'login'},
      ),
    );
    return body.dateTime('expiresAt');
  }

  /// Spends a code and adopts the session it returns.
  ///
  /// Throws [ApiException] with code `FORBIDDEN` if the number belongs to
  /// someone who is not a driver. That check is made here as well as on every
  /// route because the alternative is a signed-in shell that answers 403 to all
  /// four tabs, which reads as a broken app rather than as a refusal.
  Future<AuthUser> verifyOtp(String phone, String code) async {
    final Map<String, Object?> body = asObject(
      await _api.post(
        '/auth/otp/verify',
        authenticated: false,
        body: <String, String>{'phone': phone, 'code': code},
      ),
    );

    final AuthUser user = AuthUser.fromJson(body.obj('user'));
    final Map<String, Object?> tokens = body.obj('tokens');

    if (!user.isDriver) {
      // Do not keep tokens this app has no use for. The credential is real and
      // the account is fine - it is simply not a driver's, and the right place
      // for it is the customer app.
      await _revokeUnwanted(tokens.strOrNull('refreshToken'));
      throw const ApiException(
        statusCode: 403,
        code: ErrorCodes.forbidden,
        message: 'هذا الرقم غير مسجل كمندوب توصيل. راجع فرعك.',
      );
    }

    final String? refreshToken = tokens.strOrNull('refreshToken');
    if (refreshToken == null) {
      // The server omits it only for web clients, which receive an httpOnly
      // cookie instead. Reaching here means `x-client` did not arrive, and a
      // session that cannot be refreshed would die silently in fifteen minutes.
      throw const ApiException.malformed(
        'لم يصل رمز الجلسة. حدّث التطبيق أو حاول مرة أخرى.',
      );
    }

    await _api.adopt(
      StoredSession.issued(
        accessToken: tokens.str('accessToken'),
        refreshToken: refreshToken,
        expiresIn: tokens.integerOr('expiresIn', 900),
      ),
    );

    return user;
  }

  Future<AuthUser> me() async =>
      AuthUser.fromJson(asObject(await _api.get('/auth/me')));

  /// Ends the session on the server, then locally.
  ///
  /// The local clear is in a `finally` because a driver who taps "sign out" in a
  /// car park with no signal must still end up signed out on this phone. The
  /// refresh token they were holding expires on its own, and revoking it is the
  /// tidy path rather than the necessary one.
  Future<void> logout() async {
    final StoredSession? session = _api.session;
    try {
      if (session != null) {
        await _api.post(
          '/auth/logout',
          body: <String, String>{'refreshToken': session.refreshToken},
        );
      }
    } on ApiException {
      // Nothing to do. See above.
    } finally {
      await _api.forget();
    }
  }

  Future<void> _revokeUnwanted(String? refreshToken) async {
    if (refreshToken == null) return;
    try {
      await _api.post(
        '/auth/logout',
        authenticated: false,
        body: <String, String>{'refreshToken': refreshToken},
      );
    } on ApiException {
      // Best effort. The token was never stored, so the worst case is that it
      // sits unused until it expires.
    }
  }
}
