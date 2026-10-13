import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/data/orders_repository.dart';
import 'package:jack_driver/models/delivery_issue.dart';
import 'package:jack_driver/theme/app_theme.dart';
import 'package:jack_driver/widgets/report_issue_sheet.dart';
import 'package:provider/provider.dart';

const String _order = '33333333-3333-4333-8333-333333333333';

/// What `POST /driver/orders/:id/issues` answers.
Map<String, Object?> _stored({
  String type = 'customer_unreachable',
  String? note,
}) => <String, Object?>{
  'id': 'issue-1',
  'orderId': _order,
  'orderNumber': 'JK-2026-0042',
  'type': type,
  'note': note,
  'status': 'open',
  'handledByName': null,
  'resolution': null,
  'createdAt': '2026-10-10T09:00:00.000Z',
};

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  /// Opens the sheet over a bare screen, and records what the server was told.
  ///
  /// The report is returned through the sheet's own `Future`, which is what the
  /// order screen uses to decide whether to say anything - so the harness keeps
  /// it rather than asserting on the widget tree for a result.
  Future<({List<http.Request> requests, List<DeliveryIssue?> filed})> open(
    WidgetTester tester, {
    int status = 201,
    Map<String, Object?>? body,
  }) async {
    tester.view.physicalSize = const Size(1200, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final List<http.Request> requests = <http.Request>[];
    final List<DeliveryIssue?> filed = <DeliveryIssue?>[];

    final ApiClient api = ApiClient(
      tokens: TokenStore(),
      httpClient: MockClient((http.Request request) async {
        requests.add(request);
        return http.Response.bytes(
          utf8.encode(jsonEncode(body ?? _stored())),
          status,
        );
      }),
    );

    await tester.pumpWidget(
      Provider<OrdersRepository>.value(
        value: OrdersRepository(api),
        child: MaterialApp(
          theme: AppTheme.light(),
          home: Builder(
            builder: (BuildContext context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () async {
                    filed.add(
                      await showReportIssueSheet(context, orderId: _order),
                    );
                  },
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    return (requests: requests, filed: filed);
  }

  Future<void> choose(WidgetTester tester, String label) async {
    await tester.ensureVisible(find.text(label));
    await tester.tap(find.text(label));
    await tester.pump();
  }

  Future<void> send(WidgetTester tester) async {
    await tester.ensureVisible(find.text('إرسال للفرع'));
    await tester.tap(find.text('إرسال للفرع'));
    await tester.pumpAndSettle();
  }

  testWidgets('offers the seven things that actually go wrong', (
    WidgetTester tester,
  ) async {
    await open(tester);

    for (final DeliveryIssueType type in DeliveryIssueType.values) {
      expect(find.text(type.label), findsOneWidget, reason: type.wire);
    }
  });

  testWidgets('says out loud that the order will not change', (
    WidgetTester tester,
  ) async {
    // A driver who believes a report ends the delivery will ride away from a
    // customer who is still expecting them. This sentence is the feature.
    await open(tester);

    expect(find.textContaining('لن يتغير الطلب ولن يُلغى'), findsOneWidget);
  });

  testWidgets('offers no way to cancel or fail the order', (
    WidgetTester tester,
  ) async {
    await open(tester);

    expect(find.textContaining('إلغاء الطلب'), findsNothing);
    expect(find.textContaining('تعذر التسليم نهائياً'), findsNothing);
    expect(
      find.text('إلغاء'),
      findsOneWidget,
    ); // Closes the sheet, nothing more.
  });

  testWidgets('preselects nothing, and will not send without a type', (
    WidgetTester tester,
  ) async {
    // A sheet that opened with "العميل لا يرد" already chosen would collect
    // that answer from every driver who tapped send without reading, and it is
    // the one report a dispatcher acts on fastest.
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(tester);

    final Finder button = find.widgetWithText(FilledButton, 'إرسال للفرع');
    expect(tester.widget<FilledButton>(button).onPressed, isNull);
    expect(harness.requests, isEmpty);
  });

  testWidgets('sends the chosen type and nothing the driver did not write', (
    WidgetTester tester,
  ) async {
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(tester);

    await choose(tester, 'العميل لا يرد');
    await send(tester);

    expect(harness.requests, hasLength(1));
    expect(
      harness.requests.single.url.path,
      '/api/v1/driver/orders/$_order/issues',
    );

    final Map<String, Object?> body =
        jsonDecode(harness.requests.single.body) as Map<String, Object?>;

    expect(body['type'], 'customer_unreachable');
    // Absent, not `""`. A blank string is a note the dashboard would render as
    // something the driver wrote.
    expect(body.containsKey('note'), isFalse);
    // Neither the order nor the driver is claimed in the body: the order is in
    // the path and the driver is in the token.
    expect(body.keys, <String>['type']);
  });

  testWidgets('hands the stored report back to the screen that opened it', (
    WidgetTester tester,
  ) async {
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(tester);

    await choose(tester, 'العنوان غير صحيح');
    await send(tester);

    expect(harness.filed.single?.id, 'issue-1');
    expect(harness.filed.single?.status, DeliveryIssueStatus.open);
  });

  testWidgets('refuses a bare "مشكلة أخرى" before the server has to', (
    WidgetTester tester,
  ) async {
    // Mirrors the `refine` on `reportDeliveryIssueSchema`, so the driver learns
    // the rule from the field rather than from a 422 on a bad connection.
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(tester);

    await choose(tester, 'مشكلة أخرى');
    await send(tester);

    expect(harness.requests, isEmpty);
    expect(find.text('اكتب وصفاً للمشكلة، ٣ أحرف على الأقل.'), findsOneWidget);
  });

  testWidgets('turns the field red on the driver\'s action, not before it', (
    WidgetTester tester,
  ) async {
    await open(tester);

    await choose(tester, 'مشكلة أخرى');
    expect(find.text('اكتب وصفاً للمشكلة، ٣ أحرف على الأقل.'), findsNothing);

    await send(tester);
    expect(find.text('اكتب وصفاً للمشكلة، ٣ أحرف على الأقل.'), findsOneWidget);
  });

  testWidgets('asks for a description once "مشكلة أخرى" is chosen', (
    WidgetTester tester,
  ) async {
    await open(tester);

    expect(find.text('ملاحظة (اختياري)'), findsOneWidget);

    await choose(tester, 'مشكلة أخرى');

    expect(find.text('وصف المشكلة'), findsOneWidget);
    expect(find.text('ملاحظة (اختياري)'), findsNothing);
  });

  testWidgets('accepts "مشكلة أخرى" once there is something to read', (
    WidgetTester tester,
  ) async {
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(
          tester,
          body: _stored(type: 'other', note: 'الجرس لا يعمل'),
        );

    await choose(tester, 'مشكلة أخرى');
    await tester.enterText(find.byType(TextField), '  الجرس لا يعمل  ');
    await send(tester);

    final Map<String, Object?> body =
        jsonDecode(harness.requests.single.body) as Map<String, Object?>;

    expect(body['type'], 'other');
    // Trimmed. The leading spaces a phone keyboard adds are not part of what
    // the driver said.
    expect(body['note'], 'الجرس لا يعمل');
  });

  testWidgets('keeps the sheet open and says why when the server refuses', (
    WidgetTester tester,
  ) async {
    // Dismissing on a failure would lose what the driver typed and leave them
    // believing the branch had been told.
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(
          tester,
          status: 409,
          body: <String, Object?>{
            'statusCode': 409,
            'code': 'DELIVERY_ISSUE_ALREADY_OPEN',
            'message': 'سبق أن أبلغت عن هذه المشكلة.',
          },
        );

    await choose(tester, 'العميل لا يرد');
    await send(tester);

    expect(find.text('سبق أن أبلغت عن هذه المشكلة.'), findsOneWidget);
    expect(find.text('إرسال للفرع'), findsOneWidget);
    expect(harness.filed, isEmpty);
  });

  testWidgets('can be backed out of, which reports nothing', (
    WidgetTester tester,
  ) async {
    // Draggable and dismissible on purpose: nothing here is urgent to the app,
    // and trapping somebody who opened it by accident on a stairwell would be
    // the worse bug.
    final ({List<http.Request> requests, List<DeliveryIssue?> filed}) harness =
        await open(tester);

    await choose(tester, 'العميل لا يرد');
    await tester.tap(find.text('إلغاء'));
    await tester.pumpAndSettle();

    expect(harness.requests, isEmpty);
    expect(harness.filed.single, isNull);
  });
}
