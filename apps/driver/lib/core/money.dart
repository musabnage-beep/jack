/// Money, in the only representation this system recognises.
///
/// Every amount that crosses the wire is an integer count of halalas, and it
/// stays an integer here. A `double` would be the single most expensive type in
/// the app: 0.1 + 0.2 is not 0.3 in binary floating point, and a driver
/// reconciling cash at the end of a shift cannot be one halala short of the
/// figure the branch is reading off the same order.
///
/// Nothing here computes a price or an amount owed. The backend aggregates
/// earnings in SQL over delivered orders; these functions only *display* what it
/// already decided.
library;

import 'package:intl/intl.dart';

const int halalasPerRiyal = 100;

double halalasToSar(int halalas) => halalas / halalasPerRiyal;

/// The driver-facing amount: `12345` -> `'123.45 ر.س'`.
///
/// Two fraction digits always. An amount that renders as "12.5 ر.س" next to
/// "12.50 ر.س" in the same column reads as a different kind of number.
String formatMoney(
  int halalas, {
  String locale = 'ar',
  bool withSymbol = true,
}) {
  final String amount = _decimal(
    locale,
    min: 2,
    max: 2,
  ).format(halalasToSar(halalas));
  return withSymbol ? '$amount ر.س' : amount;
}

/// A quantity that may legitimately be fractional, because it is a weight.
///
/// Trailing zeros are trimmed: "2 كجم", not "2.000 كجم".
String formatQuantity(num quantity, {String locale = 'ar'}) =>
    _decimal(locale, min: 0, max: 3).format(quantity);

/// A plain count, for "3 طلبات".
String formatCount(int value, {String locale = 'ar'}) =>
    _decimal(locale, min: 0, max: 0).format(value);

/// Cached formatters, keyed by locale and by the fraction digits asked for.
///
/// `NumberFormat.decimalPattern` is not free - it resolves the locale, loads
/// its symbol table and parses a pattern string - and an order card formats a
/// money amount and a line quantity for every row it scrolls past. Each
/// instance is configured once here and never mutated afterwards, which is
/// what makes sharing it safe.
final Map<String, NumberFormat> _formatters = <String, NumberFormat>{};

NumberFormat _decimal(String locale, {required int min, required int max}) =>
    _formatters.putIfAbsent(
      '$locale:$min:$max',
      () => NumberFormat.decimalPattern(locale)
        ..minimumFractionDigits = min
        ..maximumFractionDigits = max,
    );
