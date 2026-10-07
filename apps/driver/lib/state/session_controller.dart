import 'package:flutter/foundation.dart';

import '../core/api/api_client.dart';
import '../core/api/api_exception.dart';
import '../data/auth_repository.dart';
import '../models/auth_user.dart';

enum SessionStatus {
  /// Before `bootstrap` has finished. The router shows a splash rather than
  /// guessing, because guessing wrong means a flash of the login screen for a
  /// driver who was already signed in.
  unknown,
  anonymous,
  authenticated,
}

/// Who is signed in, and whether they are still allowed to be.
class SessionController extends ChangeNotifier {
  SessionController({required ApiClient api, required AuthRepository auth})
    : _api = api,
      _auth = auth {
    // The client cannot construct this controller in its own constructor, so
    // the wiring happens here instead of as a closure over a half-built object.
    _api.onSessionLost = _onSessionLost;
  }

  final ApiClient _api;
  final AuthRepository _auth;

  SessionStatus _status = SessionStatus.unknown;
  SessionStatus get status => _status;

  AuthUser? _user;
  AuthUser? get user => _user;

  bool get isAuthenticated => _status == SessionStatus.authenticated;

  /// Restores a stored session at launch and confirms it with the server.
  ///
  /// The confirmation matters more here than in the customer app: an
  /// administrator may have retired this driver since the last launch, and a
  /// stale token would otherwise carry them into a shell whose every tab
  /// answers 403.
  Future<void> bootstrap() async {
    if (await _api.restore() == null) {
      _set(SessionStatus.anonymous, null);
      return;
    }

    try {
      final AuthUser me = await _auth.me();
      if (!me.isDriver || !me.isActive) {
        await _auth.logout();
        _set(SessionStatus.anonymous, null);
        return;
      }
      _set(SessionStatus.authenticated, me);
    } on ApiException catch (error) {
      if (error.isNetwork) {
        // The network is down, not the session. A driver opening the app in a
        // basement car park is still on shift; signing them out here would be
        // the app's fault, and the tokens are still good when signal returns.
        _set(SessionStatus.authenticated, _user);
        return;
      }
      await _auth.logout();
      _set(SessionStatus.anonymous, null);
    }
  }

  /// Adopts a session the login flow has just obtained.
  void adopt(AuthUser user) => _set(SessionStatus.authenticated, user);

  Future<void> signOut() async {
    await _auth.logout();
    _set(SessionStatus.anonymous, null);
  }

  /// The server rejected the refresh token outright - expired past its thirty
  /// days, revoked by an administrator, or replayed. Tokens are already cleared
  /// by the time this runs.
  void _onSessionLost() => _set(SessionStatus.anonymous, null);

  void _set(SessionStatus status, AuthUser? user) {
    if (_status == status && _user == user) return;
    _status = status;
    _user = user;
    notifyListeners();
  }
}
