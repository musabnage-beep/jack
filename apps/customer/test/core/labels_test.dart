import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/labels.dart';
import 'package:jack_customer/models/enums.dart';

void main() {
  group('the tracking header line', () {
    test('says something for every status a customer can land on', () {
      // The switch is exhaustive by compiler, but a blank arm is not a compile
      // error, and a header that renders an empty string is a screen that looks
      // broken rather than one that looks finished.
      for (final OrderStatus status in OrderStatus.values) {
        if (status == OrderStatus.cancelled) continue;
        expect(status.progressLine, isNotEmpty, reason: status.name);
      }
    });

    test('ends the wait out loud when the order arrives', () {
      // The brief asks for this sentence, and it has to be the header rather
      // than a toast: the customer opens this screen minutes later to check
      // that the thing in their hands is the thing they paid for.
      expect(OrderStatus.delivered.progressLine, 'تم تسليم طلبك بنجاح');
      expect(OrderStatus.arrived.progressLine, 'المندوب وصل، وهو بانتظارك');
    });

    test('stays silent on a cancellation, where the timeline speaks', () {
      // Not an oversight. A cancelled order already says so in red, further up,
      // and a second sentence saying it again reads as two separate problems.
      expect(OrderStatus.cancelled.progressLine, isEmpty);
    });

    test('keeps the past tense to the one status that earned it', () {
      // Everything before delivery is a progress report on something still
      // owed. If another arm drifted into the past tense the header would start
      // congratulating the customer on a step, and the real end of the wait
      // would read like all the rest of them.
      for (final OrderStatus status in OrderStatus.values) {
        if (status == OrderStatus.delivered) continue;
        expect(
          status.progressLine,
          isNot(contains('بنجاح')),
          reason: status.name,
        );
      }
    });
  });
}
