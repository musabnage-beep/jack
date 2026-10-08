/// Distances, as somebody reads them off a map.
library;

import 'package:intl/intl.dart';

/// Where metres stop being the useful unit: "٤٢٠ م", then "٤.٢ كم".
const int kKilometreThresholdMeters = 1000;

/// Road distance for the screen. Never a crow-flies figure.
///
/// Takes whole metres because that is what a routing provider returns and what
/// the route carries. One decimal place above a kilometre and none below it:
/// "٤.٢٣ كم" is ten metres of precision on a figure that changes when the driver
/// takes a different lane.
String formatDistance(int meters, {String locale = 'ar'}) {
  if (meters < kKilometreThresholdMeters) {
    return '${NumberFormat.decimalPattern(locale).format(meters)} م';
  }

  final NumberFormat format = NumberFormat.decimalPattern(locale)
    ..maximumFractionDigits = 1
    ..minimumFractionDigits = 0;
  return '${format.format(meters / kKilometreThresholdMeters)} كم';
}
