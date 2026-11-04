/// Dates, always shown in the store's time.
///
/// Every timestamp from the API is UTC. The store runs on Asia/Riyadh, which is
/// UTC+3 with no daylight saving - so the conversion is a fixed offset and needs
/// no timezone database.
///
/// The locale is `ar`, never `ar_SA`. ICU resolves `ar_SA` to the Umm al-Qura
/// calendar, which would print an order's date as a Hijri one - correct, and not
/// what a delivery window is being compared against.
library;

import 'package:intl/intl.dart';

const Duration riyadhOffset = Duration(hours: 3);

DateTime toRiyadh(DateTime instant) => instant.toUtc().add(riyadhOffset);

/// Latin digits, which is the numbering system the rest of the app already uses.
///
/// `flutter_localizations` ships its own Arabic `DateSymbols` carrying
/// `ZERODIGIT: '٠'`, so a formatted date comes back in Arabic-Indic digits.
/// `intl`'s Arabic *number* symbols carry `ZERO_DIGIT: '0'` - CLDR's default
/// numbering system for `ar` is `latn` - so money, counts and countdowns come
/// back in Latin ones. Left alone the two meet on the same screen, and the shift
/// panel reads "منذ ٣:٣٦ م" directly above "أرباح اليوم 123.45".
///
/// Latin is the side that gives way, because it is the side the amounts are on,
/// and an amount a driver reconciles cash against is the worse of the two to
/// re-render. Done here rather than at each call site: this library is the only
/// place in the app that formats a date.
String _latinDigits(String formatted) {
  const int arabicZero = 0x0660;
  const int latinZero = 0x30;
  return String.fromCharCodes(
    formatted.codeUnits.map(
      (int unit) => unit >= arabicZero && unit <= arabicZero + 9
          ? unit - arabicZero + latinZero
          : unit,
    ),
  );
}

// Built once, not per call: `DateFormat` parses its pattern string and resolves
// its locale on construction, and a shift's order history formats one or two
// timestamps for every row it scrolls past. Top-level finals in Dart are lazy,
// so these are still created after `initializeDateFormatting` has run.
final DateFormat _dateTimeFormat = DateFormat('d MMMM، h:mm a', 'ar');
final DateFormat _dateFormat = DateFormat('d MMMM y', 'ar');
final DateFormat _timeFormat = DateFormat('h:mm a', 'ar');

/// "14 مارس، 3:45 م"
String formatDateTime(DateTime instant) =>
    _latinDigits(_dateTimeFormat.format(toRiyadh(instant)));

/// "14 مارس 2026"
String formatDate(DateTime instant) =>
    _latinDigits(_dateFormat.format(toRiyadh(instant)));

/// "3:45 م"
String formatTime(DateTime instant) =>
    _latinDigits(_timeFormat.format(toRiyadh(instant)));

/// A countdown for the OTP resend button: "00:45".
String formatCountdown(Duration remaining) {
  final int seconds = remaining.isNegative ? 0 : remaining.inSeconds;
  final String minutes = '${seconds ~/ 60}'.padLeft(2, '0');
  final String rest = '${seconds % 60}'.padLeft(2, '0');
  return '$minutes:$rest';
}

/// "قبل 5 دقائق" - relative, because the useful fact on a delivery screen is how
/// long the order has been waiting, not the wall-clock time it was assigned.
String formatRelative(DateTime instant) {
  final Duration ago = DateTime.now().toUtc().difference(instant.toUtc());

  if (ago.inSeconds < 60) return 'الآن';

  final String amount = switch (ago) {
    _ when ago.inMinutes < 60 => _arabicPlural(ago.inMinutes, _minutes),
    _ when ago.inHours < 24 => _arabicPlural(ago.inHours, _hours),
    _ when ago.inDays < 7 => _arabicPlural(ago.inDays, _days),
    // Past a week, "قبل 9 أيام" is harder to place than the date itself.
    _ => '',
  };
  return amount.isEmpty ? formatDate(instant) : 'قبل $amount';
}

/// How long a shift has been running: "4 ساعات و 12 دقيقة".
String formatElapsed(DateTime since) {
  final Duration elapsed = DateTime.now().toUtc().difference(since.toUtc());
  if (elapsed.isNegative || elapsed.inMinutes < 1) return 'الآن';

  final int hours = elapsed.inHours;
  final int minutes = elapsed.inMinutes % 60;
  if (hours == 0) return _arabicPlural(minutes, _minutes);
  if (minutes == 0) return _arabicPlural(hours, _hours);
  return '${_arabicPlural(hours, _hours)} و ${_arabicPlural(minutes, _minutes)}';
}

/// A journey still to run: "10 دقائق", or "أقل من دقيقة".
///
/// Takes seconds rather than a [Duration] because that is what a route carries
/// and what `remainingSeconds` returns, and converting on the way in would be one
/// more place for a rounding difference to appear between the countdown and the
/// arrival clock shown beside it.
///
/// Rounds to the nearest minute and never shows seconds. The figure underneath is
/// a traffic estimate with an error bar of minutes; printing "9:47" would claim a
/// precision the provider never offered.
String formatRemaining(int seconds) {
  if (seconds < 60) return 'أقل من دقيقة';

  final int minutes = (seconds / 60).round();
  if (minutes < 60) return _arabicPlural(minutes, _minutes);

  final int hours = minutes ~/ 60;
  final int rest = minutes % 60;
  if (rest == 0) return _arabicPlural(hours, _hours);
  return '${_arabicPlural(hours, _hours)} و ${_arabicPlural(rest, _minutes)}';
}

/// Arabic has singular, dual and two plural forms, and getting this wrong reads
/// as broken rather than as merely informal: "قبل 2 دقائق" is not something a
/// person would write.
const List<String> _minutes = <String>['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'];
const List<String> _hours = <String>['ساعة', 'ساعتين', 'ساعات', 'ساعة'];
const List<String> _days = <String>['يوم', 'يومين', 'أيام', 'يوماً'];

String _arabicPlural(int count, List<String> forms) {
  if (count == 1) return forms[0];
  if (count == 2) return forms[1];
  // 3-10 take the broken plural; 11 and above take the accusative singular.
  if (count <= 10) return '${_digits(count)} ${forms[2]}';
  return '${_digits(count)} ${forms[3]}';
}

// Latin digits, matching [_latinDigits] above: CLDR's default numbering system
// for `ar` is `latn`, so this already groups "1,200" rather than "١٬٢٠٠".
final NumberFormat _decimal = NumberFormat.decimalPattern('ar');

String _digits(int value) => _decimal.format(value);
