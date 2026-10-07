import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/dates.dart';
import 'package:jack_driver/state/earnings_controller.dart';

/// "Today" means today in Riyadh, whatever the handset's clock is set to.
///
/// A driver whose phone is still on another country's timezone would otherwise
/// be shown a day that started at the wrong hour, and could not reconcile it
/// against the cash in their pocket.
void main() {
  test('today starts at Riyadh midnight, expressed as a UTC instant', () {
    // 2026-03-14T09:30Z is 12:30 in Riyadh, so the day began at 2026-03-13T21:00Z.
    final DateTime now = DateTime.utc(2026, 3, 14, 9, 30);
    final DateTime start = EarningsRange.today.startFrom(now);

    expect(start, DateTime.utc(2026, 3, 13, 21));
    expect(start.isUtc, isTrue);
    expect(toRiyadh(start).hour, 0);
    expect(toRiyadh(start).day, 14);
  });

  test(
    'an instant just before Riyadh midnight still belongs to the old day',
    () {
      // 2026-03-13T20:59Z is 23:59 on the 13th in Riyadh.
      final DateTime now = DateTime.utc(2026, 3, 13, 20, 59);
      expect(toRiyadh(EarningsRange.today.startFrom(now)).day, 13);
    },
  );

  test('an instant just after it belongs to the new one', () {
    final DateTime now = DateTime.utc(2026, 3, 13, 21, 1);
    expect(toRiyadh(EarningsRange.today.startFrom(now)).day, 14);
  });

  test('the wider windows count back whole Riyadh days', () {
    final DateTime now = DateTime.utc(2026, 3, 14, 9, 30);
    final DateTime today = EarningsRange.today.startFrom(now);

    expect(
      EarningsRange.week.startFrom(now),
      today.subtract(const Duration(days: 6)),
    );
    expect(
      EarningsRange.month.startFrom(now),
      today.subtract(const Duration(days: 29)),
    );
  });

  test('every window starts at a Riyadh midnight', () {
    final DateTime now = DateTime.utc(2026, 3, 14, 9, 30);
    for (final EarningsRange range in EarningsRange.values) {
      final DateTime start = toRiyadh(range.startFrom(now));
      expect(start.hour, 0, reason: range.name);
      expect(start.minute, 0, reason: range.name);
    }
  });
}
