import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/phone.dart';
import '../data/auth_repository.dart';
import '../models/auth_user.dart';

enum LoginStep { phone, code }

/// The two-step sign-in, and nothing else.
///
/// Separate from [SessionController] because they answer different questions and
/// have different lifetimes: this one is thrown away when the login screen is,
/// and it holds a phone number and a countdown that no other screen should be
/// able to read.
class LoginController extends ChangeNotifier {
  LoginController(this._auth);

  final AuthRepository _auth;

  LoginStep _step = LoginStep.phone;
  LoginStep get step => _step;

  /// Always the normalised `+9665XXXXXXXX`, never what was typed.
  ///
  /// "Resend" must address the same string "request" did, or the server would
  /// issue the second code against a different key and no code would ever match.
  String? _phone;
  String? get phone => _phone;

  bool _busy = false;
  bool get busy => _busy;

  ApiException? _error;
  ApiException? get error => _error;

  DateTime? _codeExpiresAt;

  /// Seconds until the code the server issued stops being accepted.
  Duration get timeToExpiry {
    final DateTime? expiry = _codeExpiresAt;
    if (expiry == null) return Duration.zero;
    final Duration left = expiry.difference(DateTime.now().toUtc());
    return left.isNegative ? Duration.zero : left;
  }

  bool get isCodeExpired =>
      _codeExpiresAt != null && timeToExpiry == Duration.zero;

  /// The server enforces a sixty-second gap between codes for one number. The
  /// app counts it down so the button is honestly disabled rather than pressable
  /// and refused.
  static const Duration resendCooldown = Duration(seconds: 60);

  DateTime? _lastRequestedAt;
  Timer? _ticker;

  Duration get timeToResend {
    final DateTime? last = _lastRequestedAt;
    if (last == null) return Duration.zero;
    final Duration elapsed = DateTime.now().toUtc().difference(last);
    final Duration left = resendCooldown - elapsed;
    return left.isNegative ? Duration.zero : left;
  }

  bool get canResend => !_busy && timeToResend == Duration.zero;

  /// Asks the server for a code.
  ///
  /// Returns true when the flow may advance to the code step. The number is
  /// validated here only so a typo is caught while the keyboard is still open;
  /// the server validates it again and its answer is the one that counts.
  Future<bool> requestCode(String input) async {
    final String? normalised = normaliseSaudiPhone(input);
    if (normalised == null) {
      _fail(
        const ApiException(
          statusCode: 0,
          code: ErrorCodes.validationFailed,
          message: 'أدخل رقم جوال سعودي صحيح.',
        ),
      );
      return false;
    }

    _begin();
    try {
      _codeExpiresAt = (await _auth.requestOtp(normalised)).toUtc();
      _phone = normalised;
      _lastRequestedAt = DateTime.now().toUtc();
      _step = LoginStep.code;
      _startTicking();
      return true;
    } on ApiException catch (error) {
      _fail(error);
      return false;
    } finally {
      _end();
    }
  }

  /// Asks for another code for the same number.
  Future<void> resend() async {
    final String? phone = _phone;
    if (phone == null || !canResend) return;

    _begin();
    try {
      _codeExpiresAt = (await _auth.requestOtp(phone)).toUtc();
      _lastRequestedAt = DateTime.now().toUtc();
    } on ApiException catch (error) {
      _fail(error);
    } finally {
      _end();
    }
  }

  /// Spends the code. Returns the signed-in driver, or null if it was refused.
  ///
  /// Wrong code, expired code and too many attempts are three different server
  /// codes and three different things to do about it, so they are left as they
  /// arrive rather than flattened into "login failed".
  Future<AuthUser?> submitCode(String code) async {
    final String? phone = _phone;
    if (phone == null) return null;

    _begin();
    try {
      final AuthUser user = await _auth.verifyOtp(phone, code.trim());
      _stopTicking();
      return user;
    } on ApiException catch (error) {
      _fail(error);
      return null;
    } finally {
      _end();
    }
  }

  /// Back to the number, to fix a typo.
  void editPhone() {
    _stopTicking();
    _step = LoginStep.phone;
    _error = null;
    _codeExpiresAt = null;
    notifyListeners();
  }

  void clearError() {
    if (_error == null) return;
    _error = null;
    notifyListeners();
  }

  void _begin() {
    _busy = true;
    _error = null;
    notifyListeners();
  }

  void _end() {
    _busy = false;
    notifyListeners();
  }

  void _fail(ApiException error) {
    _error = error;
    notifyListeners();
  }

  /// Drives the two countdowns on screen. One second is the coarsest tick that
  /// still reads as a countdown rather than as a number that jumps.
  void _startTicking() {
    _ticker?.cancel();
    _ticker = Timer.periodic(const Duration(seconds: 1), (Timer _) {
      if (timeToResend == Duration.zero && isCodeExpired) _stopTicking();
      notifyListeners();
    });
  }

  void _stopTicking() {
    _ticker?.cancel();
    _ticker = null;
  }

  @override
  void dispose() {
    _stopTicking();
    super.dispose();
  }
}
