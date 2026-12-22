import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/api/api_exception.dart';
import 'package:jack_customer/core/preferences.dart';
import 'package:jack_customer/data/auth_repository.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/state/session_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/fake_api.dart';

Map<String, Object?> customerJson({
  String fullName = 'مصعب ناجع',
  String status = 'active',
  String locale = 'ar',
}) => <String, Object?>{
  'id': 'cus_1',
  'role': 'customer',
  'status': status,
  'fullName': fullName,
  'phone': '+966512345678',
  'email': null,
  'locale': locale,
  'phoneVerifiedAt': '2026-08-29T09:00:00.000Z',
};

Map<String, Object?> tokensJson({String? refreshToken = 'refresh_1'}) =>
    <String, Object?>{
      'accessToken': 'access_1',
      'refreshToken': ?refreshToken,
      'expiresIn': 900,
    };

/// A stored session that has not expired, as the token store would hold it.
String storedSessionJson() => jsonEncode(<String, Object?>{
  'accessToken': 'access_stored',
  'refreshToken': 'refresh_stored',
  'expiresAt': DateTime.now()
      .toUtc()
      .add(const Duration(hours: 1))
      .toIso8601String(),
});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late FakeApi api;
  late SessionController session;

  Future<void> build({String? storedSession}) async {
    FlutterSecureStorage.setMockInitialValues(<String, String>{
      'jm_customer_session': ?storedSession,
    });
    SharedPreferences.setMockInitialValues(<String, Object>{});

    api = FakeApi();
    session = SessionController(
      api: api.client,
      auth: AuthRepository(api.client),
      preferences: await Preferences.open(),
      // The launch splash floor is a cold-start concern, not a state-machine
      // one; zero it so these tests assert the resolved state without waiting.
      minimumSplash: Duration.zero,
    );
  }

  tearDown(() => session.dispose());

  group('bootstrap', () {
    test('starts unknown, so no guard acts before the answer is in', () async {
      await build();
      expect(session.status, SessionStatus.unknown);
      expect(session.isSignedIn, isFalse);
    });

    test(
      'with nothing stored it settles anonymous without asking the server',
      () async {
        await build();
        await session.bootstrap();
        expect(session.status, SessionStatus.anonymous);
        expect(session.customer, isNull);
        expect(api.requests, isEmpty);
      },
    );

    test('a stored token is verified, not taken on trust', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      expect(api.requests.single.method, 'GET');
      expect(api.requests.single.path, endsWith('/auth/me'));
      expect(session.status, SessionStatus.authenticated);
      expect(session.customer!.firstName, 'مصعب');
    });

    test(
      'a verified phone with no name is its own state, not signed in',
      () async {
        // A customer here holds a valid token but has no name to put on an
        // order; a guard that only asks "signed in?" would let them through.
        await build(storedSession: storedSessionJson());
        api.reply(customerJson(fullName: ''));
        await session.bootstrap();

        expect(session.status, SessionStatus.needsProfile);
        expect(session.isSignedIn, isFalse);
        expect(session.customer, isNotNull);
      },
    );

    test('a revoked token signs the customer out', () async {
      await build(storedSession: storedSessionJson());
      // The read is refused, and so is the rotation that follows it.
      api.replyError(401, ErrorCodes.tokenExpired, 'انتهت صلاحية الجلسة');
      api.replyError(401, ErrorCodes.refreshTokenReused, 'جلسة غير صالحة');
      await session.bootstrap();

      expect(session.status, SessionStatus.anonymous);
      expect(session.customer, isNull);
      expect(api.client.isAuthenticated, isFalse);
    });

    test('being offline at launch does not sign anyone out', () async {
      // Signing a customer out because a lift has no signal would be the app's
      // fault, not the credential's. Optimism costs a redirect later.
      await build(storedSession: storedSessionJson());
      api.replyNetworkFailure();
      await session.bootstrap();

      expect(session.status, SessionStatus.authenticated);
      expect(session.customer, isNull, reason: 'nothing was read');
      expect(api.client.isAuthenticated, isTrue, reason: 'tokens kept');
    });

    test('adopts the locale the account is set to', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson(locale: 'en'));
      await session.bootstrap();
      expect(session.locale, AppLocale.en);
    });
  });

  group('otp sign-in', () {
    test(
      'requestOtp returns the server clock, not a guess made here',
      () async {
        await build();
        api.reply(<String, Object?>{
          'expiresAt': '2026-08-29T09:35:00.000Z',
          'resendAfter': 60,
        });
        final DateTime expiresAt = await session.requestOtp('+966512345678');

        expect(expiresAt, DateTime.parse('2026-08-29T09:35:00.000Z'));
        expect(api.requests.single.path, endsWith('/auth/otp/request'));
        expect(api.requests.single.body, <String, Object?>{
          'phone': '+966512345678',
          'purpose': 'login',
        });
        // The OTP endpoints must not require the session they are creating.
        expect(session.status, SessionStatus.unknown);
      },
    );

    test(
      'verifying adopts the session and reports a brand-new account',
      () async {
        await build();
        api.reply(<String, Object?>{
          'user': customerJson(fullName: ''),
          'tokens': tokensJson(),
          'isNewAccount': true,
        });
        final OtpResult result = await session.verifyOtp(
          '+966512345678',
          '1234',
        );

        expect(result.isNewAccount, isTrue);
        expect(session.status, SessionStatus.needsProfile);
        expect(api.client.isAuthenticated, isTrue);
        expect(api.client.session!.accessToken, 'access_1');
      },
    );

    test('an existing account with a name lands straight in the app', () async {
      await build();
      api.reply(<String, Object?>{
        'user': customerJson(),
        'tokens': tokensJson(),
        'isNewAccount': false,
      });
      final OtpResult result = await session.verifyOtp('+966512345678', '1234');

      expect(result.isNewAccount, isFalse);
      expect(session.status, SessionStatus.authenticated);
    });

    test(
      'a session with no refresh token is refused rather than adopted',
      () async {
        // Only possible if `x-client` did not reach the server. Continuing would
        // strand the customer at the first token expiry.
        await build();
        api.reply(<String, Object?>{
          'user': customerJson(),
          'tokens': tokensJson(refreshToken: null),
          'isNewAccount': false,
        });

        await expectLater(
          session.verifyOtp('+966512345678', '1234'),
          throwsA(isA<ApiExceptionMissingRefreshToken>()),
        );
        expect(api.client.isAuthenticated, isFalse);
        expect(session.status, SessionStatus.unknown);
      },
    );

    test(
      'a wrong code leaves the app anonymous with the reason intact',
      () async {
        await build();
        api.replyError(422, ErrorCodes.otpInvalid, 'رمز غير صحيح');

        await expectLater(
          session.verifyOtp('+966512345678', '0000'),
          throwsA(
            isA<ApiException>().having(
              (ApiException e) => e.code,
              'code',
              ErrorCodes.otpInvalid,
            ),
          ),
        );
        expect(api.client.isAuthenticated, isFalse);
      },
    );
  });

  group('completeProfile', () {
    test('naming the account promotes it to fully signed in', () async {
      await build();
      api.reply(<String, Object?>{
        'user': customerJson(fullName: ''),
        'tokens': tokensJson(),
        'isNewAccount': true,
      });
      await session.verifyOtp('+966512345678', '1234');
      expect(session.status, SessionStatus.needsProfile);

      api.reply(customerJson());
      await session.completeProfile(fullName: 'مصعب ناجع');

      expect(session.status, SessionStatus.authenticated);
      expect(session.customer!.fullName, 'مصعب ناجع');
      expect(api.requests.last.body, <String, Object?>{
        'fullName': 'مصعب ناجع',
        'locale': 'ar',
      });
    });

    test(
      'an empty email is sent as an explicit null, to clear the field',
      () async {
        // Omitting the key leaves the address on file; the two are not the same
        // request.
        await build(storedSession: storedSessionJson());
        api.reply(customerJson());
        await session.bootstrap();

        api.reply(customerJson());
        await session.completeProfile(fullName: 'مصعب ناجع', email: '');
        final Map<String, Object?> body =
            api.requests.last.body! as Map<String, Object?>;
        expect(body.containsKey('email'), isTrue);
        expect(body['email'], isNull);
      },
    );
  });

  group('signing out', () {
    test('revokes the token server-side and forgets it locally', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      api.reply(null, status: 204);
      await session.signOut();

      expect(api.requests.last.path, endsWith('/auth/logout'));
      expect(api.requests.last.body, <String, Object?>{
        'refreshToken': 'refresh_stored',
      });
      expect(session.status, SessionStatus.anonymous);
      expect(session.customer, isNull);
      expect(api.client.isAuthenticated, isFalse);
    });

    test('signs out locally even when the revoke call fails', () async {
      // A customer who taps "sign out" on a train must not still be signed in
      // when the tunnel ends.
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      api.replyNetworkFailure();
      await session.signOut();

      expect(session.status, SessionStatus.anonymous);
      expect(api.client.isAuthenticated, isFalse);
    });

    test('onSessionLost moves the app without another round trip', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();
      final int before = api.requests.length;

      session.onSessionLost();

      expect(session.status, SessionStatus.anonymous);
      expect(session.customer, isNull);
      expect(api.requests, hasLength(before));
    });

    test('onSessionLost is a no-op once already anonymous', () async {
      await build();
      await session.bootstrap();

      int notifications = 0;
      session.addListener(() => notifications++);
      session.onSessionLost();

      expect(notifications, 0);
      expect(session.status, SessionStatus.anonymous);
    });
  });

  group('deleting the account', () {
    test('closes it server-side and leaves nothing on the device', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      api.reply(null, status: 204);
      await session.deleteAccount();

      expect(api.requests.last.method, 'DELETE');
      expect(api.requests.last.path, endsWith('/auth/me'));
      expect(session.status, SessionStatus.anonymous);
      expect(session.customer, isNull);
      expect(api.client.isAuthenticated, isFalse);
    });

    test('a refusal leaves the customer signed in, unlike signing out', () async {
      // The open order the server is objecting to is one the customer has to go
      // and deal with, and they cannot do that from the login screen. This is
      // the deliberate difference from `signOut`, which clears regardless.
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      api.replyError(
        409,
        ErrorCodes.accountHasOpenOrders,
        'Finish or cancel your open orders before deleting your account.',
      );

      await expectLater(
        session.deleteAccount(),
        throwsA(
          isA<ApiException>().having(
            (ApiException e) => e.code,
            'code',
            ErrorCodes.accountHasOpenOrders,
          ),
        ),
      );
      expect(session.status, SessionStatus.authenticated);
      expect(api.client.isAuthenticated, isTrue, reason: 'tokens kept');
    });

    test('a network failure is not mistaken for a deletion', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson());
      await session.bootstrap();

      api.replyNetworkFailure();

      await expectLater(session.deleteAccount(), throwsA(isA<ApiException>()));
      expect(session.status, SessionStatus.authenticated);
      expect(api.client.isAuthenticated, isTrue);
    });
  });

  group('locale', () {
    test('defaults to Arabic and persists a change', () async {
      await build();
      await session.bootstrap();
      expect(session.locale, AppLocale.ar);

      int notifications = 0;
      session.addListener(() => notifications++);
      await session.setLocale(AppLocale.en);

      expect(session.locale, AppLocale.en);
      expect(notifications, 1);
      final SharedPreferences prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('jm.locale'), 'en');
    });

    test('setting the locale it is already on changes nothing', () async {
      await build();
      await session.bootstrap();

      int notifications = 0;
      session.addListener(() => notifications++);
      await session.setLocale(AppLocale.ar);

      expect(notifications, 0);
    });
  });

  group('refreshCustomer', () {
    test('re-reads the account when there is a session', () async {
      await build(storedSession: storedSessionJson());
      api.reply(customerJson(fullName: 'مصعب'));
      await session.bootstrap();

      api.reply(customerJson(fullName: 'مصعب ناجع'));
      await session.refreshCustomer();

      expect(session.customer!.fullName, 'مصعب ناجع');
      expect(api.requests, hasLength(2));
    });

    test('asks for nothing when there is no session to refresh', () async {
      await build();
      await session.bootstrap();
      await session.refreshCustomer();
      expect(api.requests, isEmpty);
    });
  });
}
