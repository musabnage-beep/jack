import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:jack_customer/core/dates.dart';

void main() {
  // The same call `main()` makes. Without it every `DateFormat(..., 'ar')`
  // throws LocaleDataException, which is why the app states it rather than
  // relying on a localization delegate having loaded first.
  setUpAll(() => initializeDateFormatting('ar'));

  group('toRiyadh', () {
    test('shifts UTC by a fixed three hours, with no daylight saving', () {
      // Asia/Riyadh is UTC+3 all year, so the conversion needs no timezone
      // database - and it must not drift in July.
      final DateTime winter = DateTime.utc(2026, 1, 15, 21, 30);
      final DateTime summer = DateTime.utc(2026, 7, 15, 21, 30);
      expect(toRiyadh(winter).hour, 0);
      expect(toRiyadh(winter).day, 16);
      expect(toRiyadh(summer).hour, 0);
      expect(toRiyadh(summer).day, 16);
      expect(riyadhOffset, const Duration(hours: 3));
    });

    test('converts a local instant to store time, not to the phone time', () {
      // A customer whose phone is set to another country must not be told
      // their order was placed at a time the branch was shut.
      final DateTime instant = DateTime.utc(2026, 8, 29, 6, 30);
      expect(
        toRiyadh(instant.toLocal()),
        toRiyadh(instant),
        reason: 'the same moment, however the device holds it',
      );
    });
  });

  group('formatDate', () {
    test('stays on the Gregorian calendar', () {
      // The locale is `ar`, never `ar_SA`: ICU resolves `ar_SA` to Umm al-Qura
      // and would print a Hijri year, which is not what a delivery slot is
      // compared against. Asserting the month name rather than the year: the
      // digits are Arabic-Indic, but "أغسطس" exists only in the Gregorian
      // calendar - Umm al-Qura would print a Hijri month here.
      expect(formatDate(DateTime.utc(2026, 8, 29, 6, 30)), contains('أغسطس'));
    });

    test('reports the Riyadh day, not the UTC one', () {
      // 22:30 UTC is already tomorrow in the store.
      final DateTime lateUtc = DateTime.utc(2026, 8, 29, 22, 30);
      expect(toRiyadh(lateUtc).day, 30);
      expect(
        formatDate(lateUtc),
        isNot(equals(formatDate(DateTime.utc(2026, 8, 29, 6)))),
      );
    });
  });

  group('formatCountdown', () {
    test('pads both halves, so the OTP button does not jitter', () {
      expect(formatCountdown(const Duration(seconds: 45)), '00:45');
      expect(formatCountdown(const Duration(seconds: 5)), '00:05');
      expect(formatCountdown(const Duration(minutes: 1, seconds: 5)), '01:05');
      expect(formatCountdown(const Duration(minutes: 10)), '10:00');
    });

    test('an elapsed countdown reads zero rather than counting backwards', () {
      expect(formatCountdown(Duration.zero), '00:00');
      expect(formatCountdown(const Duration(seconds: -30)), '00:00');
    });
  });

  group('formatRemaining', () {
    test('under a minute is a phrase, never a number of seconds', () {
      // "الوصول بعد ٤٠ ثانية" invites a customer to stand at the door and
      // count, against a provider's estimate that is minutes wide.
      expect(formatRemaining(0), 'أقل من دقيقة');
      expect(formatRemaining(59), 'أقل من دقيقة');
    });

    test('rounds to the nearest minute rather than truncating', () {
      // 100 seconds is nearer two minutes than one. Flooring it would say
      // "دقيقة" and be wrong by most of a minute.
      expect(formatRemaining(60), 'دقيقة');
      expect(formatRemaining(89), 'دقيقة');
      expect(formatRemaining(100), 'دقيقتين');
      expect(formatRemaining(120), 'دقيقتين');
    });

    test('uses the plural forms Arabic actually has', () {
      expect(formatRemaining(300), contains('دقائق'));
      expect(formatRemaining(1800), contains('دقيقة'));
      expect(formatRemaining(1800), isNot(contains('دقائق')));
    });

    test('a whole hour drops the minutes rather than saying "و ٠"', () {
      expect(formatRemaining(3600), 'ساعة');
      expect(formatRemaining(7200), 'ساعتين');
    });

    test('an hour and a bit reads as both halves', () {
      final String long = formatRemaining(3600 + 600);
      expect(long, startsWith('ساعة'));
      expect(long, contains('دقائق'));
    });
  });

  group('formatRelative', () {
    DateTime ago(Duration duration) =>
        DateTime.now().toUtc().subtract(duration);

    test('anything under a minute is simply "now"', () {
      expect(formatRelative(ago(const Duration(seconds: 5))), 'الآن');
      expect(formatRelative(ago(const Duration(seconds: 59))), 'الآن');
    });

    test('uses the singular and dual forms Arabic actually has', () {
      // "قبل 2 دقائق" is not something a person would write.
      expect(formatRelative(ago(const Duration(minutes: 1))), 'قبل دقيقة');
      expect(formatRelative(ago(const Duration(minutes: 2))), 'قبل دقيقتين');
      expect(formatRelative(ago(const Duration(hours: 1))), 'قبل ساعة');
      expect(formatRelative(ago(const Duration(hours: 2))), 'قبل ساعتين');
      expect(formatRelative(ago(const Duration(days: 1))), 'قبل يوم');
      expect(formatRelative(ago(const Duration(days: 2))), 'قبل يومين');
    });

    test('three to ten take the broken plural', () {
      expect(
        formatRelative(ago(const Duration(minutes: 5))),
        contains('دقائق'),
      );
      expect(formatRelative(ago(const Duration(hours: 5))), contains('ساعات'));
      expect(formatRelative(ago(const Duration(days: 5))), contains('أيام'));
    });

    test('eleven and above take the accusative singular', () {
      expect(
        formatRelative(ago(const Duration(minutes: 30))),
        contains('دقيقة'),
      );
      expect(
        formatRelative(ago(const Duration(minutes: 30))),
        isNot(contains('دقائق')),
      );
      expect(formatRelative(ago(const Duration(hours: 12))), contains('ساعة'));
    });

    test('past a week it falls back to the date itself', () {
      final DateTime old = ago(const Duration(days: 9));
      expect(formatRelative(old), isNot(startsWith('قبل')));
      expect(formatRelative(old), formatDate(old));
    });

    test('each unit hands over at its own boundary', () {
      // 59 minutes is still minutes; 60 is an hour. 23 hours is still hours.
      expect(
        formatRelative(ago(const Duration(minutes: 59))),
        contains('دقيقة'),
      );
      expect(formatRelative(ago(const Duration(minutes: 60))), 'قبل ساعة');
      expect(formatRelative(ago(const Duration(hours: 23))), contains('ساعة'));
      expect(formatRelative(ago(const Duration(hours: 24))), 'قبل يوم');
      expect(formatRelative(ago(const Duration(days: 6))), contains('أيام'));
      expect(
        formatRelative(ago(const Duration(days: 7))),
        isNot(startsWith('قبل')),
      );
    });
  });
}
