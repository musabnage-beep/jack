import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/money.dart';

/// Money is halalas, and a driver reconciling cash at the end of a shift has to
/// read the same figure the branch is reading off the same order.
void main() {
  test('halalas convert without a floating point surprise', () {
    expect(halalasToSar(12345), 123.45);
    expect(halalasToSar(0), 0);
    expect(halalasToSar(1), 0.01);
  });

  group('formatMoney', () {
    test('always shows two fraction digits', () {
      expect(formatMoney(12345, locale: 'en'), '123.45 ر.س');
      expect(formatMoney(1200, locale: 'en'), '12.00 ر.س');
      expect(formatMoney(1250, locale: 'en'), '12.50 ر.س');
      expect(formatMoney(0, locale: 'en'), '0.00 ر.س');
    });

    test('can drop the symbol for a column that carries its own heading', () {
      expect(formatMoney(12345, locale: 'en', withSymbol: false), '123.45');
    });

    test('the default locale still ends in the riyal symbol', () {
      expect(formatMoney(12345), endsWith(' ر.س'));
    });

    test('two amounts one halala apart never render the same', () {
      expect(formatMoney(1250), isNot(formatMoney(1251)));
    });
  });

  test('formatQuantity trims trailing zeros on a weight', () {
    expect(formatQuantity(2, locale: 'en'), '2');
    expect(formatQuantity(2.5, locale: 'en'), '2.5');
    expect(formatQuantity(1.125, locale: 'en'), '1.125');
  });

  test('formatCount is a plain count', () {
    expect(formatCount(3, locale: 'en'), '3');
  });
}
