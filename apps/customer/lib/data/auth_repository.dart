import '../core/api/api_client.dart';
import '../core/auth/token_store.dart';
import '../models/customer.dart';
import '../models/enums.dart';
import '../models/json.dart';

/// Sign-in by phone, the only way a customer account comes into existence.
///
/// There is no password anywhere in this flow. A customer proves they hold a
/// number by receiving a code on it, and `verifyOtp` creates the account on
/// first use - which is why it reports [OtpResult.isNewAccount] rather than
/// making the app ask "register or log in?" before it can possibly know.
class AuthRepository {
  const AuthRepository(this._api);

  final ApiClient _api;

  /// Returns when the code stops being accepted, so the resend countdown is the
  /// server's clock rather than a guess made here.
  Future<DateTime> requestOtp(String phone, {String purpose = 'login'}) async {
    final Map<String, Object?> body = asObject(
      await _api.post(
        '/auth/otp/request',
        authenticated: false,
        body: <String, Object?>{'phone': phone, 'purpose': purpose},
      ),
    );
    return body.dateTime('expiresAt');
  }

  /// Exchanges the code for a session and persists it.
  Future<OtpResult> verifyOtp(String phone, String code) async {
    final Map<String, Object?> body = asObject(
      await _api.post(
        '/auth/otp/verify',
        authenticated: false,
        body: <String, Object?>{'phone': phone, 'code': code},
      ),
    );

    final Customer customer = Customer.fromJson(body.obj('user'));
    final IssuedTokens tokens = IssuedTokens.fromJson(body.obj('tokens'));
    final String? refreshToken = tokens.refreshToken;

    if (refreshToken == null) {
      // Only possible if `x-client` did not reach the server, in which case the
      // refresh token went into a cookie this app has no jar for. Continuing
      // would strand the customer at the first token expiry.
      throw const ApiExceptionMissingRefreshToken();
    }

    await _api.adopt(
      StoredSession.issued(
        accessToken: tokens.accessToken,
        refreshToken: refreshToken,
        expiresIn: tokens.expiresIn,
      ),
    );

    return OtpResult(
      customer: customer,
      isNewAccount: body.boolean('isNewAccount'),
    );
  }

  Future<Customer> me() async =>
      Customer.fromJson(asObject(await _api.get('/auth/me')));

  Future<Customer> completeProfile({
    required String fullName,
    String? email,
    AppLocale locale = AppLocale.ar,
  }) async {
    final Map<String, Object?> body = asObject(
      await _api.post(
        '/auth/me/profile',
        body: <String, Object?>{
          'fullName': fullName,
          // `null` clears the address on file; omitting the key leaves it
          // alone. The two are not the same request, so an empty box is sent
          // as an explicit null rather than as nothing.
          if (email != null) 'email': email.isEmpty ? null : email,
          'locale': locale.wire,
        },
      ),
    );
    return Customer.fromJson(body);
  }

  /// Revokes the refresh token server-side, then forgets it locally.
  ///
  /// The local clear happens even if the call fails: a customer who taps "sign
  /// out" on a train must not still be signed in when the tunnel ends.
  Future<void> logout() async {
    final StoredSession? session = _api.session;
    try {
      if (session != null) {
        await _api.post(
          '/auth/logout',
          authenticated: false,
          body: <String, Object?>{'refreshToken': session.refreshToken},
        );
      }
    } on Object {
      // Deliberately swallowed - see above.
    } finally {
      await _api.forget();
    }
  }

  /// Closes the account for good, then forgets the session.
  ///
  /// Unlike [logout], a failure here is *not* swallowed. Signing out locally
  /// after a deletion the server refused would tell the customer their account
  /// is gone when it is not, and the common refusal is one they can act on: an
  /// order still out for delivery. The local clear only runs once the server has
  /// said 204, and it runs here rather than being left to the caller because the
  /// tokens are already revoked by then and every later call would 401.
  Future<void> deleteAccount() async {
    await _api.delete('/auth/me');
    await _api.forget();
  }
}

class OtpResult {
  const OtpResult({required this.customer, required this.isNewAccount});

  final Customer customer;
  final bool isNewAccount;
}

class ApiExceptionMissingRefreshToken implements Exception {
  const ApiExceptionMissingRefreshToken();

  @override
  String toString() => 'The server issued no refresh token for this client';
}
