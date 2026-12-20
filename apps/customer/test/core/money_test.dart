import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/money.dart';

void main() {
  group('sarToHalalas', () {
    test('converts whole and fractional riyals', () {
      expect(sarToHalalas(1), 100);
      expect(sarToHalalas(0), 0);
      expect(sarToHalalas(12.34), 1234);
    });

    test('survives binary floating point', () {
      // 19.99 * 100 is 1998.9999999999998 in IEEE 754. Truncating would charge
      // the customer a halala less than the shelf price on every such item.
      expect(sarToHalalas(19.99), 1999);
      expect(sarToHalalas(0.1 + 0.2), 30);
    });

    test('refuses an amount finer than one halala', () {
      expect(() => sarToHalalas(12.345), throwsA(isA<MoneyError>()));
      expect(() => sarToHalalas(double.nan), throwsA(isA<MoneyError>()));
      expect(() => sarToHalalas(double.infinity), throwsA(isA<MoneyError>()));
    });
  });

  test('halalasToSar is the exact inverse for representable amounts', () {
    for (final int halalas in <int>[0, 1, 99, 100, 1999, 123456]) {
      expect(sarToHalalas(halalasToSar(halalas)), halalas);
    }
  });

  group('formatMoney', () {
    test('always shows two fraction digits', () {
      // Locale-independent check: the fraction separator is followed by exactly
      // two digits, whatever script those digits are drawn in.
      final String half = formatMoney(1250, withSymbol: false);
      final String whole = formatMoney(1200, withSymbol: false);
      expect(half.split(RegExp(r'[.,٫]')).last.length, 2);
      expect(whole.split(RegExp(r'[.,٫]')).last.length, 2);
    });

    test('carries the currency unless asked not to', () {
      expect(formatMoney(1250).endsWith('ر.س'), isTrue);
      expect(formatMoney(1250, withSymbol: false).contains('ر.س'), isFalse);
    });

    test('renders a negative amount, for a discount line', () {
      expect(formatMoney(-500).isNotEmpty, isTrue);
    });
  });

  test('formatBasisPoints turns 1500 into a percentage', () {
    expect(formatBasisPoints(1500).endsWith('٪'), isTrue);
    // 1500bp is 15%, not 1500% and not 0.15%.
    expect(formatBasisPoints(1500).contains(RegExp('15|١٥')), isTrue);
  });

  group('formatDiscountPercent', () {
    test('drops the decimals that a real markdown produces', () {
      // 11.50 off 14.00 is 17.857%. Almost no genuine price pair lands on a
      // round percentage, so this is the normal case and not the edge.
      expect(formatDiscountPercent(1785).contains(RegExp(r'[.,٫]')), isFalse);
      expect(formatDiscountPercent(1785).endsWith('٪'), isTrue);
    });

    test('never rounds a discount up', () {
      // 18.51% off is not "19% off", and the basket total would say so.
      expect(formatDiscountPercent(1851).contains(RegExp('18|١٨')), isTrue);
      expect(formatDiscountPercent(1899).contains(RegExp('18|١٨')), isTrue);
    });
  });

  test('formatQuantity trims trailing zeros on a weight', () {
    // "2 كجم", never "2.000 كجم".
    expect(formatQuantity(2).contains(RegExp(r'[.,٫]')), isFalse);
    expect(formatQuantity(0.25).contains(RegExp(r'[.,٫]')), isTrue);
  });
}
