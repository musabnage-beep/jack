import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/phone.dart';

/// The app and the API must agree on what a phone number *is*.
///
/// `requestOtp` and `resend` send whatever this returns. If the two calls
/// normalised differently, the resend would address a different string than the
/// request did and the code the driver received would never match.
void main() {
  group('normaliseSaudiPhone', () {
    const String canonical = '+966512345678';

    test('every accepted form lands on the same E.164 string', () {
      for (final String input in <String>[
        '+966512345678',
        '00966512345678',
        '0512345678',
        '512345678',
        '+966 51 234 5678',
        '05-1234-5678',
        '  0512345678  ',
      ]) {
        expect(normaliseSaudiPhone(input), canonical, reason: input);
      }
    });

    test('rejects what is not a Saudi mobile', () {
      for (final String input in <String>[
        '',
        '05123456789',
        '0412345678',
        '+9715012345678',
        '966512345678x',
        '+966412345678',
      ]) {
        expect(normaliseSaudiPhone(input), isNull, reason: input);
        expect(isValidSaudiPhone(input), isFalse, reason: input);
      }
    });
  });

  group('formatSaudiPhone', () {
    test('groups an E.164 number for reading', () {
      expect(formatSaudiPhone('+966512345678'), '+966 51 234 5678');
    });

    test('returns anything else untouched rather than mangling it', () {
      expect(formatSaudiPhone('0512345678'), '0512345678');
      expect(formatSaudiPhone('+9665123456'), '+9665123456');
    });
  });

  group('formatSaudiPhoneLtr', () {
    // The leading `+` is bidi-neutral, so in the Arabic paragraphs this app is
    // made of it is handed to the surrounding direction and the number renders
    // as `966 51 234 5678+`. A driver reading that out to a dispatcher gets it
    // wrong, so the number is wrapped in an isolate wherever the page's own
    // direction lays it out.
    test('wraps the readable number in an LTR isolate', () {
      expect(
        formatSaudiPhoneLtr('+966512345678'),
        '\u2066+966 51 234 5678\u2069',
      );
    });

    test('the isolate is invisible, so the number still reads as itself', () {
      final String isolated = formatSaudiPhoneLtr('+966512345678');
      expect(
        isolated.replaceAll('\u2066', '').replaceAll('\u2069', ''),
        formatSaudiPhone('+966512345678'),
      );
    });
  });

  test('dialable strips only the punctuation a dialer chokes on', () {
    expect(dialable('+966 51 234 5678'), '+966512345678');
  });
}
