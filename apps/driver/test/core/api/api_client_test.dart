import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/core/auth/token_store.dart';

http.Response _json(Object? body, [int status = 200]) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status);

StoredSession _session({Duration ttl = const Duration(minutes: 15)}) =>
    StoredSession(
      accessToken: 'access_1',
      refreshToken: 'refresh_1',
      expiresAt: DateTime.now().toUtc().add(ttl),
    );

Map<String, Object?> _tokens(String access, String refresh) =>
    <String, Object?>{
      'tokens': <String, Object?>{
        'accessToken': access,
        'refreshToken': refresh,
        'expiresIn': 900,
      },
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  group('requests', () {
    test(
      'identifies itself as a mobile client and carries the token',
      () async {
        late http.BaseRequest seen;
        final ApiClient api = ApiClient(
          tokens: TokenStore(),
          httpClient: MockClient((http.Request request) async {
            seen = request;
            return _json(<String, Object?>{'ok': true});
          }),
        );
        await api.adopt(_session());

        final Object? body = await api.get('/driver/me');

        expect(body, <String, Object?>{'ok': true});
        expect(seen.url.path, '/api/v1/driver/me');
        // `x-client: mobile` is what makes the server return a refresh token in
        // the body rather than setting a cookie the app cannot read.
        expect(seen.headers['x-client'], 'mobile');
        expect(seen.headers['authorization'], 'Bearer access_1');
      },
    );

    test('an unauthenticated call sends no token at all', () async {
      late http.BaseRequest seen;
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          seen = request;
          return _json(<String, Object?>{'expiresAt': 'x'});
        }),
      );
      await api.adopt(_session());

      await api.post(
        '/auth/otp/request',
        body: <String, Object?>{'phone': '+966512345678'},
        authenticated: false,
      );

      expect(seen.headers.containsKey('authorization'), isFalse);
    });

    test('query parameters travel as given', () async {
      late http.BaseRequest seen;
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          seen = request;
          return _json(<String, Object?>{});
        }),
      );

      await api.get(
        '/driver/orders',
        query: <String, String>{'scope': 'active', 'page': '2'},
        authenticated: false,
      );

      expect(seen.url.queryParameters, <String, String>{
        'scope': 'active',
        'page': '2',
      });
    });
  });

  group('errors', () {
    test('an envelope becomes an ApiException with its code intact', () async {
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient(
          (http.Request request) async => _json(<String, Object?>{
            'statusCode': 409,
            'code': 'DRIVER_ON_ACTIVE_DELIVERY',
            'message': 'لا يمكن إنهاء الدوام أثناء توصيل طلب.',
            'requestId': 'req_1',
          }, 409),
        ),
      );

      await expectLater(
        api.get('/driver/me', authenticated: false),
        throwsA(
          isA<ApiException>()
              .having(
                (ApiException e) => e.code,
                'code',
                ErrorCodes.driverOnActiveDelivery,
              )
              .having((ApiException e) => e.statusCode, 'statusCode', 409)
              // Arabic must survive the wire: decoding as latin-1 would turn
              // the whole message into mojibake.
              .having(
                (ApiException e) => e.message,
                'message',
                'لا يمكن إنهاء الدوام أثناء توصيل طلب.',
              )
              .having((ApiException e) => e.requestId, 'requestId', 'req_1'),
        ),
      );
    });

    test('field errors are reachable by path', () async {
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient(
          (http.Request request) async => _json(<String, Object?>{
            'statusCode': 422,
            'code': 'VALIDATION_FAILED',
            'message': 'تحقق من المدخلات.',
            'details': <String, Object?>{
              'reason': <String>['السبب مطلوب.'],
            },
          }, 422),
        ),
      );

      try {
        await api.post('/driver/orders/x/actions', authenticated: false);
        fail('expected an ApiException');
      } on ApiException catch (error) {
        expect(error.fieldError('reason'), 'السبب مطلوب.');
        expect(error.fieldError('note'), isNull);
      }
    });

    test(
      'a reply that is not JSON is a bug, not the driver\'s fault',
      () async {
        final ApiClient api = ApiClient(
          tokens: TokenStore(),
          httpClient: MockClient(
            (http.Request request) async =>
                http.Response.bytes(utf8.encode('<html>502</html>'), 200),
          ),
        );

        await expectLater(
          api.get('/driver/me', authenticated: false),
          throwsA(
            isA<ApiException>().having(
              (ApiException e) => e.code,
              'code',
              ErrorCodes.malformedResponse,
            ),
          ),
        );
      },
    );

    test('a socket failure is a network error, and is retryable', () async {
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient(
          (http.Request request) async =>
              throw const SocketException('no route to host'),
        ),
      );

      await expectLater(
        api.get('/driver/me', authenticated: false),
        throwsA(
          isA<ApiException>()
              .having((ApiException e) => e.isNetwork, 'isNetwork', isTrue)
              .having((ApiException e) => e.isRetryable, 'isRetryable', isTrue),
        ),
      );
    });

    test('204 decodes to nothing rather than a parse failure', () async {
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient(
          (http.Request request) async => http.Response('', 204),
        ),
      );

      expect(await api.post('/auth/logout', authenticated: false), isNull);
    });
  });

  group('token rotation', () {
    test('a 401 rotates once and replays the original request', () async {
      int protectedCalls = 0;
      int refreshCalls = 0;

      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            refreshCalls += 1;
            return _json(_tokens('access_2', 'refresh_2'));
          }
          protectedCalls += 1;
          return protectedCalls == 1
              ? _json(<String, Object?>{'code': 'TOKEN_EXPIRED'}, 401)
              : _json(<String, Object?>{'id': 'courier_1'});
        }),
      );
      await api.adopt(_session());

      final Object? body = await api.get('/driver/me');

      expect(body, <String, Object?>{'id': 'courier_1'});
      expect(refreshCalls, 1);
      expect(protectedCalls, 2);
      expect(api.session?.accessToken, 'access_2');
    });

    test('the replay is the same request, key and all', () async {
      // The replay after a rotation is the only retry the app makes without
      // being asked. If it minted a new key on the way through, a "delivered"
      // that the server had already committed before answering 401 would arrive
      // a second time as a brand-new request.
      final List<String?> keys = <String?>[];
      int protectedCalls = 0;

      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            return _json(_tokens('access_2', 'refresh_2'));
          }
          keys.add(request.headers['idempotency-key']);
          protectedCalls += 1;
          return protectedCalls == 1
              ? _json(<String, Object?>{'code': 'TOKEN_EXPIRED'}, 401)
              : _json(<String, Object?>{'id': 'ord_1'});
        }),
      );
      await api.adopt(_session());

      await api.post('/driver/orders/ord_1/actions', idempotencyKey: 'key-1');

      expect(keys, <String>['key-1', 'key-1']);
    });

    test('a second 401 gives up instead of looping', () async {
      int refreshCalls = 0;
      int protectedCalls = 0;

      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            refreshCalls += 1;
            return _json(_tokens('access_2', 'refresh_2'));
          }
          protectedCalls += 1;
          return _json(<String, Object?>{'code': 'TOKEN_INVALID'}, 401);
        }),
      );
      await api.adopt(_session());

      await expectLater(api.get('/driver/me'), throwsA(isA<ApiException>()));
      expect(refreshCalls, 1);
      expect(protectedCalls, 2);
    });

    test('concurrent callers share one rotation', () async {
      // Three requests fire on a cold start. Independent rotations would each
      // spend the same refresh token, and the server reads a reused refresh
      // token as theft - it would revoke the session of a driver mid-shift.
      int refreshCalls = 0;
      final Map<String, int> attempts = <String, int>{};

      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          final String path = request.url.path;
          if (path.endsWith('/auth/refresh')) {
            refreshCalls += 1;
            return _json(_tokens('access_2', 'refresh_2'));
          }
          attempts[path] = (attempts[path] ?? 0) + 1;
          return attempts[path] == 1
              ? _json(<String, Object?>{'code': 'TOKEN_EXPIRED'}, 401)
              : _json(<String, Object?>{'ok': true});
        }),
      );
      await api.adopt(_session());

      await Future.wait<Object?>(<Future<Object?>>[
        api.get('/driver/me'),
        api.get('/driver/orders'),
        api.post('/driver/me/heartbeat'),
      ]);

      expect(refreshCalls, 1);
    });

    test('an expired token is rotated before it is spent', () async {
      int refreshCalls = 0;
      String? tokenSeen;

      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            refreshCalls += 1;
            return _json(_tokens('access_2', 'refresh_2'));
          }
          tokenSeen = request.headers['authorization'];
          return _json(<String, Object?>{'ok': true});
        }),
      );
      await api.adopt(_session(ttl: const Duration(seconds: 5)));

      await api.get('/driver/me');

      expect(refreshCalls, 1);
      expect(tokenSeen, 'Bearer access_2');
    });

    test(
      'a rotation that never reached the server keeps the session',
      () async {
        // A basement car park must not sign a driver out.
        bool lost = false;
        final ApiClient api = ApiClient(
          tokens: TokenStore(),
          httpClient: MockClient((http.Request request) async {
            if (request.url.path.endsWith('/auth/refresh')) {
              throw const SocketException('no route to host');
            }
            return _json(<String, Object?>{'code': 'TOKEN_EXPIRED'}, 401);
          }),
        )..onSessionLost = () => lost = true;
        await api.adopt(_session());

        await expectLater(api.get('/driver/me'), throwsA(isA<ApiException>()));

        expect(lost, isFalse);
        expect(api.isAuthenticated, isTrue);
        expect(await TokenStore().read(), isNotNull);
      },
    );

    test('a rotation the server refused ends the session for good', () async {
      bool lost = false;
      final ApiClient api = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            return _json(<String, Object?>{
              'code': 'REFRESH_TOKEN_REUSED',
            }, 401);
          }
          return _json(<String, Object?>{'code': 'TOKEN_EXPIRED'}, 401);
        }),
      )..onSessionLost = () => lost = true;
      await api.adopt(_session());

      await expectLater(api.get('/driver/me'), throwsA(isA<ApiException>()));

      expect(lost, isTrue);
      expect(api.isAuthenticated, isFalse);
      expect(await TokenStore().read(), isNull);
    });
  });

  group('persistence', () {
    test('a session survives a restart', () async {
      final ApiClient first = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async => _json(null)),
      );
      await first.adopt(_session());

      final ApiClient second = ApiClient(
        tokens: TokenStore(),
        httpClient: MockClient((http.Request request) async => _json(null)),
      );
      expect(await second.restore(), isNotNull);
      expect(second.session?.refreshToken, 'refresh_1');
    });

    test(
      'forget leaves nothing behind for the next driver on the handset',
      () async {
        final ApiClient api = ApiClient(
          tokens: TokenStore(),
          httpClient: MockClient((http.Request request) async => _json(null)),
        );
        await api.adopt(_session());
        await api.forget();

        expect(api.isAuthenticated, isFalse);
        expect(await TokenStore().read(), isNull);
      },
    );
  });
}
