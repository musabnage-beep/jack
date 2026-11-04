/// Distances, as somebody reads them off a map.
library;

import 'package:intl/intl.dart';

/// Where metres stop being the useful unit: "420 م", then "4.2 كم".
const int kKilometreThresholdMeters = 1000;

/// Road distance for the screen. Never a crow-flies figure.
///
/// Takes whole metres because that is what a routing provider returns and what
/// the route carries. One decimal place above a kilometre and none below it:
/// "4.23 كم" is ten metres of precision on a figure that changes when the driver
/// takes a different lane.
String formatDistance(int meters, {String locale = 'ar'}) {
  if (meters < kKilometreThresholdMeters) {
    return '${_decimal(locale, max: 0).format(meters)} م';
  }
  return '${_decimal(locale, max: 1).format(meters / kKilometreThresholdMeters)}'
      ' كم';
}

// Cached per locale and precision, for the same reason as in `money.dart`: a
// route card re-renders this on every location pulse, and `decimalPattern`
// resolves the locale, loads a symbol table and parses a pattern every time it
// is constructed. Configured once here and never mutated, which is what makes
// sharing one instance safe.
final Map<String, NumberFormat> _formatters = <String, NumberFormat>{};

NumberFormat _decimal(String locale, {required int max}) =>
    _formatters.putIfAbsent(
      '$locale:$max',
      () => NumberFormat.decimalPattern(locale)
        ..minimumFractionDigits = 0
        ..maximumFractionDigits = max,
    );
