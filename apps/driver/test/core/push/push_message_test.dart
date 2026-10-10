import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/push/push_message.dart';

const String _order = '33333333-3333-4333-8333-333333333333';

PushMessage message({
  String id = 'fcm-1',
  String? title = 'طلب جديد',
  String? body = 'طلب JK-2026-0042',
  Map<String, String> data = const <String, String>{},
}) {
  return PushMessage(id: id, title: title, body: body, data: data);
}

void main() {
  group('where a tap lands', () {
    test('goes to the order a new assignment names', () {
      final PushMessage push = message(
        data: <String, String>{
          'type': 'order_assigned',
          'orderId': _order,
          'screen': 'order',
        },
      );

      expect(push.route, '/orders/$_order');
      expect(push.orderId, _order);
    });

    test('goes to the list when the order is no longer the driver\'s', () {
      // The server sends `screen: orders` for an unassignment and a
      // cancellation precisely because `GET /driver/orders/:id` answers 404 for
      // an order that has moved on, and a tap that lands on an error page turns
      // the clearest message in the product into a bug report.
      final PushMessage push = message(
        data: <String, String>{
          'type': 'order_unassigned',
          'orderId': _order,
          'screen': 'orders',
        },
      );

      expect(push.route, '/orders');
    });

    test('goes to المستحقات for a settlement', () {
      expect(
        message(
          data: <String, String>{
            'type': 'cash_settled',
            'settlementId': 'settlement-1',
            'screen': 'earnings',
          },
        ).route,
        '/earnings',
      );
    });

    test('goes nowhere for a screen the app does not know', () {
      // The destination is *derived* from `screen`, never read from it as a
      // path, so no payload can send the app somewhere the switch does not
      // name - and an unrecognised one stays put rather than guessing.
      expect(message(data: <String, String>{'screen': 'admin'}).route, isNull);
      expect(
        message(data: <String, String>{'screen': '/orders'}).route,
        isNull,
      );
      expect(message().route, isNull);
    });

    test('drops an order id that is not a UUID before interpolating it', () {
      // Every id the server puts in `data` is a v4 UUID, so anything else is a
      // bug or a forgery. A crafted one would otherwise be pasted straight into
      // a route.
      for (final String forged in <String>[
        '../../login',
        '33333333-3333-4333-8333',
        'me',
        '',
      ]) {
        final PushMessage push = message(
          data: <String, String>{'orderId': forged, 'screen': 'order'},
        );

        expect(push.orderId, isNull, reason: forged);
        // Falls back to the list rather than to `/orders/../../login`.
        expect(push.route, '/orders', reason: forged);
      }
    });

    test('is a convenience and not the authorisation', () {
      // Worth stating as a test because the route is assembled client-side: a
      // UUID that belongs to somebody else's order is well-formed, routes
      // fine, and is refused by the server when the screen reads it.
      const String other = '99999999-9999-4999-8999-999999999999';

      expect(
        message(
          data: <String, String>{'orderId': other, 'screen': 'order'},
        ).route,
        '/orders/$other',
      );
    });
  });

  group('what counts as the same message', () {
    test('is the transport\'s own id when there is one', () {
      expect(message(id: 'fcm-7').dedupeKey, 'fcm-7');
    });

    test('falls back to the payload when the platform supplied no id', () {
      // A tray tap replayed as both an initial message and an open event can
      // arrive with no id at all, and two banners for one order is how drivers
      // learn to ignore the one that mattered.
      final PushMessage first = message(
        id: '',
        data: <String, String>{'type': 'order_assigned', 'orderId': _order},
      );
      final PushMessage second = message(
        id: '',
        data: <String, String>{'type': 'order_assigned', 'orderId': _order},
      );

      expect(first.dedupeKey, second.dedupeKey);
    });

    test('tells an acknowledgement from the resolution that follows it', () {
      // Two different pieces of news about one report, seconds apart. The id
      // normally separates them; the fallback has to as well.
      final PushMessage acknowledged = message(
        id: '',
        title: 'جارٍ معالجة ملاحظتك',
        body: 'الفرع يتابع المشكلة',
        data: <String, String>{
          'type': 'delivery_issue_update',
          'issueId': 'issue-1',
        },
      );
      final PushMessage resolved = message(
        id: '',
        title: 'تم الرد على ملاحظتك',
        body: 'تحدثنا مع العميل',
        data: <String, String>{
          'type': 'delivery_issue_update',
          'issueId': 'issue-1',
        },
      );

      expect(acknowledged.dedupeKey, isNot(resolved.dedupeKey));
    });

    test('tells two orders apart without an id', () {
      expect(
        message(id: '', data: <String, String>{'orderId': _order}).dedupeKey,
        isNot(
          message(
            id: '',
            data: <String, String>{
              'orderId': '44444444-4444-4444-4444-444444444444',
            },
          ).dedupeKey,
        ),
      );
    });

    test('never carries the server\'s own dedupe key', () {
      // That column names a notification row; a second employee's action may
      // legitimately produce another one. A client deciding what to show from
      // it would be making a server's decision with a client's information.
      expect(
        message(
          data: <String, String>{'dedupeKey': 'order_assigned:x:y'},
        ).dedupeKey,
        'fcm-1',
      );
    });
  });

  group('whether there is anything to show', () {
    test('is false for a data-only message, which is a signal to refresh', () {
      expect(
        message(
          title: null,
          body: null,
          data: <String, String>{'type': 'order_assigned'},
        ).hasText,
        isFalse,
      );
      expect(message(title: '', body: '').hasText, isFalse);
    });

    test('is true as soon as either line has words', () {
      expect(message(title: 'طلب جديد', body: null).hasText, isTrue);
      expect(message(title: null, body: 'طلب JK-2026-0042').hasText, isTrue);
    });
  });
}
