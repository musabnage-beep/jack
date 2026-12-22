import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_client.dart';
import '../core/api/api_exception.dart';
import '../core/preferences.dart';
import '../data/auth_repository.dart';
import '../models/customer.dart';
import '../models/enums.dart';

/// Where the app is in the sign-in journey.
///
/// [needsProfile] is a state of its own rather than a flag on [authenticated]:
/// a customer at that point holds a valid token and can be robbed of it by a
/// route guard that only asks "signed in?", but has no name to put on an order.
enum SessionStatus { unknown, anonymous, needsProfile, authenticated }

/// The signed-in customer, and the only place the app decides whether it has one.
///
/// Nothing else calls `AuthRepository`. Two places that could both adopt a
/// session would eventually disagree about which one is current, and the API
/// client holds exactly one.
class SessionController extends ChangeNotifier {
  SessionController({
    required ApiClient api,
    required AuthRepository auth,
    required Preferences preferences,
    Duration minimumSplash = const Duration(milliseconds: 2200),
  }) : _api = api,
       _auth = auth,
       _preferences = preferences,
       _minimumSplash = minimumSplash;

  final ApiClient _api;
  final AuthRepository _auth;
  final Preferences _preferences;
  final Duration _minimumSplash;

  SessionStatus _status = SessionStatus.unknown;
  Customer? _customer;
  AppLocale _locale = AppLocale.ar;

  SessionStatus get status => _status;
  Customer? get customer => _customer;
  AppLocale get locale => _locale;
  bool get isSignedIn => _status == SessionStatus.authenticated;

  /// How long the launch will hold the splash screen waiting for the server.
  ///
  /// Much shorter than the client's own request timeout, because this is not
  /// the only budget in play: a stored access token is usually stale by the
  /// next launch, so `me()` rotates first and the worst case is *two* full
  /// request timeouts end to end. On an unreachable server that is forty
  /// seconds of a purple screen with a spinner and no way out, which is
  /// indistinguishable from a crash.
  ///
  /// Running out costs nothing, because the answer is one the app already has a
  /// default for - the same optimistic one it gives when the device is offline.
  static const Duration _launchDeadline = Duration(seconds: 6);

  /// Resolves the launch state: is there a stored session, and is it still real?
  ///
  /// A stored token is not taken on trust. It may have been revoked from another
  /// device, or the account suspended, and finding that out at the first product
  /// tap would put the failure somewhere the customer cannot explain.
  ///
  /// But the check does not *gate* the launch. It is started, given
  /// [_launchDeadline] to answer, and then left to run; whatever it finds is
  /// applied whenever it lands, including after the customer is already looking
  /// at the shop.
  Future<void> bootstrap() async {
    // The branded splash is only on screen while the status is [unknown]; the
    // router pulls it away the instant this resolves. With no stored token that
    // can happen in a single frame, so the intro never plays. Floor every
    // bootstrap-path resolution to [_minimumSplash] from now, so the animation
    // is always seen through at least once on a cold start.
    final DateTime notBefore = DateTime.now().add(_minimumSplash);

    _locale = _preferences.locale;

    final bool hadSession = await _api.restore() != null;
    if (!hadSession) {
      await _holdUntil(notBefore);
      _set(SessionStatus.anonymous, null);
      return;
    }

    try {
      await _validate(notBefore).timeout(_launchDeadline);
    } on TimeoutException {
      _set(SessionStatus.authenticated, null);
    }
  }

  /// Waits until [notBefore], if that moment is still ahead. Used only to keep
  /// the launch splash on screen for its minimum; it never delays a resolution
  /// the customer is actively waiting on (sign-in, profile, refresh).
  Future<void> _holdUntil(DateTime notBefore) async {
    final Duration remaining = notBefore.difference(DateTime.now());
    if (remaining > Duration.zero) {
      await Future<void>.delayed(remaining);
    }
  }

  /// Asks the server who this token belongs to, and never throws: every outcome
  /// it can have is a session state, and the caller above may have stopped
  /// waiting for it.
  Future<void> _validate(DateTime notBefore) async {
    try {
      final Customer customer = await _auth.me();
      await _holdUntil(notBefore);
      _adopt(customer);
    } on ApiException catch (error) {
      await _holdUntil(notBefore);
      if (error.isNetwork) {
        // Offline at launch. The token is probably fine, and signing the
        // customer out because a lift has no signal would be the app's fault.
        // Optimism costs a redirect later; pessimism costs a re-login now.
        _set(SessionStatus.authenticated, null);
        return;
      }
      await _auth.logout();
      _set(SessionStatus.anonymous, null);
    }
  }

  Future<DateTime> requestOtp(String phone) => _auth.requestOtp(phone);

  Future<OtpResult> verifyOtp(String phone, String code) async {
    final OtpResult result = await _auth.verifyOtp(phone, code);
    _adopt(result.customer);
    return result;
  }

  Future<void> completeProfile({
    required String fullName,
    String? email,
  }) async {
    _adopt(
      await _auth.completeProfile(
        fullName: fullName,
        email: email,
        locale: _locale,
      ),
    );
  }

  /// Re-reads the customer after something the server owns may have changed.
  Future<void> refreshCustomer() async {
    if (_api.session == null) return;
    _adopt(await _auth.me());
  }

  Future<void> setLocale(AppLocale locale) async {
    if (_locale == locale) return;
    _locale = locale;
    await _preferences.setLocale(locale);
    notifyListeners();
  }

  Future<void> signOut() async {
    await _auth.logout();
    _set(SessionStatus.anonymous, null);
  }

  /// Closes the account, which also ends the session.
  ///
  /// The exception is allowed through so the screen can show why a refusal
  /// happened, and the state only moves to anonymous on success - a customer
  /// told "finish your open order first" must still be signed in to go and do
  /// that.
  Future<void> deleteAccount() async {
    await _auth.deleteAccount();
    _set(SessionStatus.anonymous, null);
  }

  /// The session ended without the customer asking - a revoked refresh token, a
  /// suspension. The tokens are already gone by the time this runs; this only
  /// moves the app's own state so the router can react.
  void onSessionLost() {
    if (_status == SessionStatus.anonymous) return;
    _set(SessionStatus.anonymous, null);
  }

  void _adopt(Customer customer) {
    _locale = customer.locale;
    _set(
      customer.needsProfile
          ? SessionStatus.needsProfile
          : SessionStatus.authenticated,
      customer,
    );
  }

  void _set(SessionStatus status, Customer? customer) {
    _status = status;
    _customer = customer;
    notifyListeners();
  }
}
