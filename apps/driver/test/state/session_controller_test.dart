import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/data/auth_repository.dart';
import 'package:jack_driver/models/auth_user.dart';
import 'package:jack_driver/state/session_controller.dart';

/// A stand-in for `/auth/me`, `/auth/logout` and `/auth/refresh`.
class _Server {
  /// The account the server says this token belongs to.
  String role = 'driver';
  String accountStatus = 'active';

  /// Set to fail `/auth/me` at the transport, before it ever arrives.
  bool offline = false;

  /// Set to have the server refuse `/auth/me` outright.
  http.Response? refusal;

  int logouts = 0;

  http.Client get client => MockClient((http.Request request) async {
    final String path = request.url.path;

    if (path.endsWith('/auth/refresh')) {
      // The refresh token is as dead as the access token it was sent to
      // replace. A rotation the server refuses is final.
      return _error(401, ErrorCodes.tokenInvalid, 'انتهت صلاحية الجلسة.');
    }
    if (path.endsWith('/auth/logout')) {
      logouts += 1;
      return http.Response('', 204);
    }

    if (offline) throw http.ClientException('no route to host');
    final http.Response? refused = refusal;
    if (refused != null) return refused;

    // `/auth/me` is not a public route. Answering it for an unauthenticated
    // request would let a failed rotation look like a successful read.
    if (request.headers['authorization'] == null) {
      return _error(401, ErrorCodes.tokenInvalid, 'انتهت صلاحية الجلسة.');
    }

    return http.Response.bytes(
      utf8.encode(
        jsonEncode(<String, Object?>{
          'id': 'user_1',
          'role': role,
          'status': accountStatus,
          'fullName': 'فهد العتيبي',
          'phone': '+966512345678',
        }),
      ),
      200,
    );
  });
}

http.Response _error(int status, String code, String message) =>
    http.Response.bytes(
      utf8.encode(
        jsonEncode(<String, Object?>{
          'statusCode': status,
          'code': code,
          'message': message,
        }),
      ),
      status,
    );

class _Harness {
  _Harness({
    required this.server,
    required this.api,
    required this.auth,
    required this.session,
  });

  final _Server server;
  final ApiClient api;
  final AuthRepository auth;
  final SessionController session;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  /// Builds the controller over a phone that may or may not already hold a
  /// session, which is the only input `bootstrap` has.
  Future<_Harness> boot({bool stored = true}) async {
    final _Server server = _Server();
    final TokenStore tokens = TokenStore();
    if (stored) {
      await tokens.write(
        StoredSession(
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: DateTime.now().toUtc().add(const Duration(minutes: 15)),
        ),
      );
    }

    final ApiClient api = ApiClient(tokens: tokens, httpClient: server.client);
    final AuthRepository auth = AuthRepository(api);
    return _Harness(
      server: server,
      api: api,
      auth: auth,
      session: SessionController(api: api, auth: auth),
    );
  }

  const AuthUser driver = AuthUser(
    id: 'user_1',
    role: 'driver',
    status: 'active',
    fullName: 'فهد العتيبي',
    phone: '+966512345678',
  );

  group('bootstrap', () {
    test('a phone with no stored session is simply anonymous', () async {
      final _Harness h = await boot(stored: false);
      expect(h.session.status, SessionStatus.unknown);

      await h.session.bootstrap();

      expect(h.session.status, SessionStatus.anonymous);
      // Nothing went wrong, so the login screen has nothing to apologise for.
      expect(h.session.expired, isFalse);
    });

    test(
      'a stored session the server confirms carries the driver in',
      () async {
        final _Harness h = await boot();

        await h.session.bootstrap();

        expect(h.session.status, SessionStatus.authenticated);
        expect(h.session.user?.id, 'user_1');
        expect(h.session.expired, isFalse);
      },
    );

    test('a stored session the server refuses says so on the way out', () async {
      // The driver did not do this - an administrator revoked the token, or it
      // aged past its thirty days - so the login screen explains itself rather
      // than appearing out of nowhere.
      final _Harness h = await boot();
      h.server.refusal = _error(
        401,
        ErrorCodes.tokenInvalid,
        'انتهت صلاحية الجلسة.',
      );

      await h.session.bootstrap();

      expect(h.session.status, SessionStatus.anonymous);
      expect(h.session.expired, isTrue);
      // And the dead token is gone from the phone.
      expect(h.api.session, isNull);
    });

    test('no signal is not a dead session', () async {
      // A driver opening the app in a basement car park is still on shift.
      // Signing them out here would be the app's fault, and the tokens are
      // still good when the signal returns.
      final _Harness h = await boot();
      h.server.offline = true;

      await h.session.bootstrap();

      expect(h.session.status, SessionStatus.authenticated);
      expect(h.session.expired, isFalse);
      expect(h.api.session, isNotNull);
    });

    test('a retired driver is signed out without an excuse', () async {
      // An administrator deactivated this courier since the last launch. The
      // session was real and the app did nothing wrong, so there is no expiry
      // notice to show - only a login screen.
      final _Harness h = await boot();
      h.server.accountStatus = 'inactive';

      await h.session.bootstrap();

      expect(h.session.status, SessionStatus.anonymous);
      expect(h.session.expired, isFalse);
      expect(h.server.logouts, 1);
    });

    test(
      'a customer who installed the driver app is refused at the door',
      () async {
        final _Harness h = await boot();
        h.server.role = 'customer';

        await h.session.bootstrap();

        expect(h.session.status, SessionStatus.anonymous);
        expect(h.session.expired, isFalse);
      },
    );
  });

  group('the expiry notice', () {
    test('a revoked token mid-shift ends the session and says so', () async {
      // Not bootstrap's doing: the driver was already signed in and working
      // when the access token aged out. The client failed to rotate it and
      // told the controller, which is the wiring this asserts.
      final _Harness h = await boot();
      await h.session.bootstrap();
      expect(h.session.isAuthenticated, isTrue);

      await h.api.adopt(
        StoredSession(
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: DateTime.now().toUtc().subtract(
            const Duration(minutes: 15),
          ),
        ),
      );
      await expectLater(h.auth.me(), throwsA(isA<ApiException>()));

      expect(h.session.status, SessionStatus.anonymous);
      expect(h.session.expired, isTrue);
    });

    test('signing in again clears it', () async {
      final _Harness h = await boot();
      h.server.refusal = _error(
        401,
        ErrorCodes.tokenInvalid,
        'انتهت صلاحية الجلسة.',
      );
      await h.session.bootstrap();
      expect(h.session.expired, isTrue);

      h.session.adopt(driver);

      expect(h.session.status, SessionStatus.authenticated);
      expect(h.session.expired, isFalse);
    });

    test('a deliberate exit needs no apology', () async {
      final _Harness h = await boot();
      await h.session.bootstrap();

      await h.session.signOut();

      expect(h.session.status, SessionStatus.anonymous);
      expect(h.session.expired, isFalse);
      expect(h.api.session, isNull);
    });
  });
}
