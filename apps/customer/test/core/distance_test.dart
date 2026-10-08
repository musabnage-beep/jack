import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/distance.dart';

void main() {
  // `locale: 'en'` throughout, and not because the app ever renders it that way.
  // `flutter test` carries no ICU locale data, so `NumberFormat('ar')` quietly
  // falls back to ASCII digits - asserting on Arabic-Indic numerals here would
  // test the test runner's locale loading rather than the rounding below.
  group('formatDistance', () {
    test('short distances stay in metres, where the digits mean something', () {
      // "0.4 كم" is a worse answer than "400 م" for somebody deciding whether to
      // put shoes on.
      expect(formatDistance(0, locale: 'en'), '0 م');
      expect(formatDistance(400, locale: 'en'), '400 م');
      expect(formatDistance(999, locale: 'en'), '999 م');
    });

    test('hands over to kilometres at exactly a kilometre', () {
      expect(formatDistance(1000, locale: 'en'), '1 كم');
      expect(kKilometreThresholdMeters, 1000);
    });

    test('a kilometre figure keeps one decimal and no more', () {
      // Metres of precision on a four-kilometre drive is noise that reads as
      // accuracy: the route itself is only as exact as the last GPS fix.
      expect(formatDistance(4200, locale: 'en'), '4.2 كم');
      expect(formatDistance(4249, locale: 'en'), '4.2 كم');
      expect(formatDistance(12500, locale: 'en'), '12.5 كم');
    });

    test('a round kilometre count shows no decimal point at all', () {
      expect(formatDistance(3000, locale: 'en'), '3 كم');
    });
  });
}
