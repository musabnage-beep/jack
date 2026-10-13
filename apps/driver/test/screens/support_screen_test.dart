import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/core/phone.dart';
import 'package:jack_driver/data/support_repository.dart';
import 'package:jack_driver/screens/support_screen.dart';
import 'package:jack_driver/theme/app_theme.dart';
import 'package:provider/provider.dart';

/// What `GET /settings/support` answers for a store that configured everything.
const Map<String, Object?> _configured = <String, Object?>{
  'phone': '+966501234567',
  'whatsappUrl': 'https://wa.me/966501234567',
  'email': 'support@jack.sa',
  'hoursAr': '٨ص - ١٢م، كل يوم',
};

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  Future<List<http.Request>> show(
    WidgetTester tester, {
    Object? body = _configured,
    int status = 200,
  }) async {
    final List<http.Request> requests = <http.Request>[];

    final ApiClient api = ApiClient(
      tokens: TokenStore(),
      httpClient: MockClient((http.Request request) async {
        requests.add(request);
        return http.Response.bytes(utf8.encode(jsonEncode(body)), status);
      }),
    );

    await tester.pumpWidget(
      Provider<SupportRepository>.value(
        value: SupportRepository(api),
        child: MaterialApp(
          theme: AppTheme.light(),
          home: const SupportScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    return requests;
  }

  testWidgets('shows every channel the store configured, and nothing else', (
    WidgetTester tester,
  ) async {
    await show(tester);

    expect(find.text('اتصال بالدعم'), findsOneWidget);
    expect(find.text('واتساب'), findsOneWidget);
    expect(find.text('البريد الإلكتروني'), findsOneWidget);
    expect(find.text('٨ص - ١٢م، كل يوم'), findsOneWidget);
  });

  testWidgets(
    'reads the number for a person and keeps the raw one for dialling',
    (WidgetTester tester) async {
      // Two different strings, and only one of them belongs in a `tel:` URI.
      // The displayed one is wrapped in an LTR isolate: this subtitle is laid
      // out right-to-left, and a bare `+966…` renders as `966 50 123 4567+`
      // there - which a driver reading it out to a dispatcher gets wrong.
      await show(tester);

      expect(find.text(formatSaudiPhoneLtr('+966501234567')), findsOneWidget);
      expect(find.text(formatSaudiPhone('+966501234567')), findsNothing);
    },
  );

  testWidgets('prints the WhatsApp link the server built, never one it assembled', (
    WidgetTester tester,
  ) async {
    // A number turned into a `wa.me` URL by two different apps is a URL that is
    // wrong in one of them - and the one it is wrong in opens WhatsApp onto an
    // error rather than failing visibly. So the app shows a label and launches
    // the complete URL it was given; the number itself never appears here.
    await show(tester);

    expect(find.text('افتح محادثة مع الدعم'), findsOneWidget);
    expect(find.textContaining('wa.me'), findsNothing);
  });

  testWidgets('draws no tile for a channel nobody configured', (
    WidgetTester tester,
  ) async {
    await show(
      tester,
      body: <String, Object?>{
        'phone': '+966501234567',
        'whatsappUrl': null,
        'email': null,
        'hoursAr': null,
      },
    );

    expect(find.text('اتصال بالدعم'), findsOneWidget);
    expect(find.text('واتساب'), findsNothing);
    expect(find.text('البريد الإلكتروني'), findsNothing);
  });

  testWidgets('treats a blank row as unconfigured rather than as a button', (
    WidgetTester tester,
  ) async {
    // A hand-written settings row or an older build of the API could send an
    // empty string, and a tile that launches `tel:` with nothing in it is a
    // driver tapping something that does nothing.
    await show(
      tester,
      body: <String, Object?>{
        'phone': '   ',
        'whatsappUrl': '',
        'email': null,
        'hoursAr': null,
      },
    );

    expect(find.text('لا توجد قناة دعم مُعدّة'), findsOneWidget);
  });

  testWidgets(
    'says so, and sends the driver to their branch, when nothing is set',
    (WidgetTester tester) async {
      // The empty state is a correct answer and not a failure. A placeholder
      // number would send a driver standing outside a customer's door to a
      // stranger's voicemail, and they would wait there believing help was coming.
      await show(
        tester,
        body: <String, Object?>{
          'phone': null,
          'whatsappUrl': null,
          'email': null,
          'hoursAr': null,
        },
      );

      expect(find.text('لا توجد قناة دعم مُعدّة'), findsOneWidget);
      expect(find.textContaining('تواصل مع فرعك مباشرة'), findsOneWidget);
      expect(find.text('اتصال بالدعم'), findsNothing);
    },
  );

  testWidgets(
    'asks without a credential, because the session may be the problem',
    (WidgetTester tester) async {
      // The worst moment to need the support number is the moment signing in is
      // what has gone wrong.
      final List<http.Request> requests = await show(tester);

      expect(requests.single.url.path, '/api/v1/settings/support');
      expect(requests.single.headers.containsKey('authorization'), isFalse);
    },
  );

  testWidgets('points order problems at the report sheet instead', (
    WidgetTester tester,
  ) async {
    // Said out loud, because a driver standing at a door needs to know which
    // problems this screen solves and which ones belong on the order.
    await show(tester);

    expect(find.textContaining('الإبلاغ عن مشكلة'), findsOneWidget);
  });

  testWidgets('offers a retry rather than an empty screen when the read fails', (
    WidgetTester tester,
  ) async {
    await show(
      tester,
      status: 500,
      body: <String, Object?>{
        'statusCode': 500,
        'code': 'INTERNAL_ERROR',
        'message': 'حدث خطأ غير متوقع.',
      },
    );

    expect(find.text('حدث خطأ غير متوقع.'), findsOneWidget);
    // Not the empty state: "nobody configured a channel" and "we could not ask"
    // are different sentences, and only one of them is worth retrying.
    expect(find.text('لا توجد قناة دعم مُعدّة'), findsNothing);
  });
}
