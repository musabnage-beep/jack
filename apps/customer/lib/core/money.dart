/// Money, in the only representation this system recognises.
///
/// Every amount that crosses the wire is an integer count of halalas, and it
/// stays an integer here. A `double` would be the single most expensive type in
/// the app: 0.1 + 0.2 is not 0.3 in binary floating point, and a basket that
/// disagreed with the server's total by one halala would be rejected at
/// checkout by the `expectedTotal` drift check - correctly, and with no way for
/// the customer to make progress.
///
/// Nothing here computes a price. The backend is the sole authority on price,
/// discount, VAT, delivery fee and total; these functions only *display* what it
/// already decided, and convert at the one edge where a human types riyals.
library;

import 'package:intl/intl.dart';

const int halalasPerRiyal = 100;

/// 1500 basis points is 15%. Mirrors `percentToBasisPoints` in `@jack/contracts`.
const int basisPointsPerPercent = 100;

/// Raised when a value cannot be represented as whole halalas.
///
/// Deliberately not a silent round: a caller that hands over 12.345 SAR has a
/// bug, and rounding it away hides the bug in someone's total.
class MoneyError implements Exception {
  const MoneyError(this.message);

  final String message;

  @override
  String toString() => 'MoneyError: $message';
}

/// The one place riyals become halalas - used only where a person typed an amount.
int sarToHalalas(num riyals) {
  if (riyals.isNaN || riyals.isInfinite) {
    throw const MoneyError('Amount is not a finite number');
  }
  final double exact = riyals.toDouble() * halalasPerRiyal;
  final int rounded = exact.round();
  // Tolerance, not equality: 19.99 * 100 is 1998.9999999999998 in binary.
  if ((exact - rounded).abs() > 0.000001) {
    throw const MoneyError('Amount is finer than one halala');
  }
  return rounded;
}

double halalasToSar(int halalas) => halalas / halalasPerRiyal;

/// Cached formatters, keyed by locale and by the fraction digits asked for.
///
/// `NumberFormat.decimalPattern` is not free - it resolves the locale, loads
/// its symbol table and parses a pattern string - and every function below is
/// called once per product card, so a scrolling grid built a fresh identical
/// formatter for each tile of each frame. Each instance is configured once here
/// and never mutated afterwards, which is what makes sharing it safe.
final Map<String, NumberFormat> _formatters = <String, NumberFormat>{};

NumberFormat _decimal(String locale, {required int min, required int max}) =>
    _formatters.putIfAbsent(
      '$locale:$min:$max',
      () => NumberFormat.decimalPattern(locale)
        ..minimumFractionDigits = min
        ..maximumFractionDigits = max,
    );

/// `1500` -> `'15%'`, for showing the VAT line's rate.
String formatBasisPoints(int basisPoints, {String locale = 'ar'}) {
  final double percent = basisPoints / basisPointsPerPercent;
  return '${_decimal(locale, min: 0, max: 2).format(percent)}٪';
}

/// A discount, as a whole percent that is never rounded up.
///
/// `1851` -> `'18٪'`. Two decimals are right for a tax rate, which is a legal
/// figure, and wrong for an offer: "خصم 18.51٪" in a corner badge reads as a
/// measurement rather than as a deal, and it is what a markdown of 11.50 from
/// 14.00 produces every time - almost no real price pair lands on a round one.
///
/// It truncates rather than rounds because the badge is a claim about money.
/// Saying 19٪ over a price that is 18.51٪ off is an overstatement the basket
/// would then contradict; saying 18٪ is merely modest.
String formatDiscountPercent(int basisPoints, {String locale = 'ar'}) {
  final int percent = basisPoints ~/ basisPointsPerPercent;
  return '${_decimal(locale, min: 0, max: 0).format(percent)}٪';
}

/// The customer-facing amount: `12345` -> `'123.45 ر.س'`.
///
/// Two fraction digits always. A price that renders as "12.5 ر.س" next to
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
/// `stepQuantity` is 1 for a `piece` and may be 0.25 for a `kg`, so trailing
/// zeros are trimmed: "2 كجم", not "2.000 كجم".
String formatQuantity(num quantity, {String locale = 'ar'}) =>
    _decimal(locale, min: 0, max: 3).format(quantity);
