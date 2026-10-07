import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:jack_driver/core/dates.dart';

/// Every timestamp on the wire is UTC, and every timestamp on screen is Riyadh.
void main() {
  setUpAll(() async {
    await initializeDateFormatting('ar');
  });

  test('toRiyadh is a fixed +3 with no daylight saving', () {
    final DateTime winter = DateTime.utc(2026, 1, 15, 21, 30);
    final DateTime summer = DateTime.utc(2026, 7, 15, 21, 30);

    expect(toRiyadh(winter).hour, 0);
    expect(toRiyadh(winter).day, 16);
    expect(toRiyadh(summer).hour, 0);
    expect(toRiyadh(summer).day, 16);
  });

  group('formatCountdown', () {
    test('pads to mm:ss', () {
      expect(formatCountdown(const Duration(seconds: 45)), '00:45');
      expect(formatCountdown(const Duration(seconds: 60)), '01:00');
      expect(formatCountdown(const Duration(minutes: 4, seconds: 5)), '04:05');
    });

    test('a negative remainder is zero, not a minus sign', () {
      expect(formatCountdown(const Duration(seconds: -5)), '00:00');
    });
  });

  group('formatRelative', () {
    DateTime ago(Duration duration) =>
        DateTime.now().toUtc().subtract(duration);

    test('under a minute reads as now', () {
      expect(formatRelative(ago(const Duration(seconds: 20))), 'الآن');
    });

    test('uses the singular and dual forms Arabic actually has', () {
      expect(formatRelative(ago(const Duration(minutes: 1))), 'قبل دقيقة');
      expect(formatRelative(ago(const Duration(minutes: 2))), 'قبل دقيقتين');
      expect(formatRelative(ago(const Duration(hours: 1))), 'قبل ساعة');
      expect(formatRelative(ago(const Duration(hours: 2))), 'قبل ساعتين');
      expect(formatRelative(ago(const Duration(days: 1))), 'قبل يوم');
      expect(formatRelative(ago(const Duration(days: 2))), 'قبل يومين');
    });

    test('past a week it falls back to the date', () {
      final String far = formatRelative(ago(const Duration(days: 40)));
      expect(far, isNot(startsWith('قبل')));
      expect(far, formatDate(ago(const Duration(days: 40))));
    });
  });

  group('formatElapsed', () {
    test('a shift under a minute old has only just started', () {
      expect(formatElapsed(DateTime.now().toUtc()), 'الآن');
    });

    test('joins hours and minutes', () {
      final DateTime since = DateTime.now().toUtc().subtract(
        const Duration(hours: 2, minutes: 2),
      );
      expect(formatElapsed(since), 'ساعتين و دقيقتين');
    });

    test('drops the half that is zero', () {
      final DateTime since = DateTime.now().toUtc().subtract(
        const Duration(hours: 1),
      );
      expect(formatElapsed(since), 'ساعة');
    });
  });
}
