import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/phone.dart';

void main() {
  group('normaliseSaudiPhone', () {
    test('every accepted form lands on the same E.164 string', () {
      // This is the property the OTP depends on: "request code" and "resend
      // code" must key on an identical string or the second one addresses a
      // number the first never wrote a record for.
      const String expected = '+966512345678';
      for (final String input in <String>[
        '+966512345678',
        '00966512345678',
        '0512345678',
        '512345678',
        '05 12 34 56 78',
        '(05) 1234-5678',
      ]) {
        expect(normaliseSaudiPhone(input), expected, reason: input);
      }
    });

    test('returns null for anything that is not a Saudi mobile', () {
      for (final String input in <String>[
        '',
        '0112345678', // Riyadh landline
        '+971512345678', // UAE
        '05123456789', // one digit too many
        '051234567', // one digit short
        'abc',
      ]) {
        expect(normaliseSaudiPhone(input), isNull, reason: input);
      }
    });
  });

  test('isValidSaudiPhone agrees with normaliseSaudiPhone', () {
    for (final String input in <String>[
      '0512345678',
      '+966512345678',
      '0112345678',
      '',
      'nonsense',
    ]) {
      expect(
        isValidSaudiPhone(input),
        normaliseSaudiPhone(input) != null,
        reason: input,
      );
    }
  });

  test('formatSaudiPhone groups for reading and leaves junk alone', () {
    expect(formatSaudiPhone('+966512345678'), '+966 51 234 5678');
    // Not an E.164 Saudi number: shown as given rather than mangled.
    expect(formatSaudiPhone('0512345678'), '0512345678');
  });
}
