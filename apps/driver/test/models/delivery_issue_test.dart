import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/models/delivery_issue.dart';

void main() {
  group('parsing', () {
    test('every wire value round-trips', () {
      for (final DeliveryIssueType type in DeliveryIssueType.values) {
        expect(DeliveryIssueType.parse(type.wire), type);
      }
      for (final DeliveryIssueStatus status in DeliveryIssueStatus.values) {
        expect(DeliveryIssueStatus.parse(status.wire), status);
      }
    });

    test('an unknown value falls back rather than throwing', () {
      // A server that ships a type this build has never heard of must not put a
      // driver's phone into a red screen halfway through a delivery. `other`
      // and `open` are the honest fallbacks: both say "a human should look".
      expect(DeliveryIssueType.parse('customer_rude'), DeliveryIssueType.other);
      expect(DeliveryIssueStatus.parse('escalated'), DeliveryIssueStatus.open);
    });

    test('reads one report, including the reply and who wrote it', () {
      // The name matters: "رد عليك محمد" is a different message from "رد عليك
      // الفرع", and the first one is why drivers keep filing reports.
      final DeliveryIssue issue = DeliveryIssue.fromJson(<String, Object?>{
        'id': 'issue-1',
        'orderId': '33333333-3333-4333-8333-333333333333',
        'orderNumber': 'JK-2026-0042',
        'type': 'wrong_address',
        'note': 'الشقة ٤ فاضية',
        'status': 'resolved',
        'handledByName': 'محمد',
        'resolution': 'تحدثنا مع العميل، سلّم الطلب للجار',
        'createdAt': '2026-10-10T09:00:00.000Z',
      });

      expect(issue.type, DeliveryIssueType.wrongAddress);
      expect(issue.status, DeliveryIssueStatus.resolved);
      expect(issue.handledByName, 'محمد');
      expect(issue.resolution, 'تحدثنا مع العميل، سلّم الطلب للجار');
      expect(issue.createdAt.isUtc, isTrue);
    });

    test('reads an unanswered report without inventing a reply', () {
      final DeliveryIssue issue = DeliveryIssue.fromJson(<String, Object?>{
        'id': 'issue-2',
        'orderId': '33333333-3333-4333-8333-333333333333',
        'orderNumber': 'JK-2026-0042',
        'type': 'customer_unreachable',
        'note': null,
        'status': 'open',
        'handledByName': null,
        'resolution': null,
        'createdAt': '2026-10-10T09:00:00.000Z',
      });

      expect(issue.note, isNull);
      expect(issue.handledByName, isNull);
      expect(issue.resolution, isNull);
    });
  });

  group('the type', () {
    test('demands a note only for "مشكلة أخرى"', () {
      // Mirrors the `refine` on `reportDeliveryIssueSchema`. The other six say
      // the thing themselves, and a mandatory box on a motorbike in the rain
      // produces "aa" rather than information.
      for (final DeliveryIssueType type in DeliveryIssueType.values) {
        expect(
          type.requiresNote,
          type == DeliveryIssueType.other,
          reason: type.wire,
        );
      }
    });

    test('prints the same Arabic the dashboards print', () {
      // One wording, so a report does not read one way to the driver and
      // another to the dispatcher they are on the phone to.
      expect(DeliveryIssueType.customerUnreachable.label, 'العميل لا يرد');
      expect(DeliveryIssueType.wrongAddress.label, 'العنوان غير صحيح');
      expect(DeliveryIssueType.customerPostponed.label, 'العميل طلب التأجيل');
      expect(DeliveryIssueType.storeDelayed.label, 'المتجر متأخر');
      expect(DeliveryIssueType.deliveryAttemptFailed.label, 'تعذر التسليم');
      expect(DeliveryIssueType.orderProblem.label, 'مشكلة في الطلب');
      expect(DeliveryIssueType.other.label, 'مشكلة أخرى');
    });
  });

  group('the status', () {
    test('counts an acknowledged report as still needing a human', () {
      expect(DeliveryIssueStatus.open.isOpen, isTrue);
      expect(DeliveryIssueStatus.acknowledged.isOpen, isTrue);
      expect(DeliveryIssueStatus.resolved.isOpen, isFalse);
    });

    test('has no way to say an order was cancelled or failed', () {
      // Closing a report and closing an order are different acts through
      // different routes, and collapsing them would be the auto-cancellation
      // this feature exists to refuse.
      expect(
        DeliveryIssueStatus.values.map((DeliveryIssueStatus s) => s.wire),
        <String>['open', 'acknowledged', 'resolved'],
      );
    });
  });
}
