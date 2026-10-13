/// Saudi mobile numbers, normalised exactly as the API normalises them.
///
/// This is a deliberate duplicate of `saudiPhoneSchema` in `@jack/contracts`.
/// The server still validates every number it receives - this is not a
/// substitute for that - but a driver who typed `0512345678` should be told so
/// while the keyboard is still open, not after a round trip. The forms of the
/// same number must also normalise identically on both sides, or "resend code"
/// would address a different string than "request code" did and the OTP would
/// never match.
library;

final RegExp _acceptable = RegExp(
  r'^(\+9665\d{8}|009665\d{8}|05\d{8}|5\d{8})$',
);
final RegExp _separators = RegExp(r'[\s\-()]');

/// Strips the punctuation people type, without judging the result.
String stripPhoneSeparators(String input) =>
    input.trim().replaceAll(_separators, '');

bool isValidSaudiPhone(String input) =>
    _acceptable.hasMatch(stripPhoneSeparators(input));

/// `05XXXXXXXX`, `5XXXXXXXX`, `009665XXXXXXXX` and `+9665XXXXXXXX` all land on
/// the same `+9665XXXXXXXX`. Returns null when the number is not a Saudi mobile.
String? normaliseSaudiPhone(String input) {
  final String cleaned = stripPhoneSeparators(input);
  if (!_acceptable.hasMatch(cleaned)) return null;

  final String digits = cleaned.replaceFirst(RegExp(r'^\+|^00'), '');
  final String withoutCountry = digits.startsWith('966')
      ? digits.substring(3)
      : digits;
  final String national = withoutCountry.startsWith('0')
      ? withoutCountry.substring(1)
      : withoutCountry;
  return '+966$national';
}

/// `+966512345678` -> `+966 51 234 5678`, for read-only display.
///
/// Never fed back into an input: the spaces are for the eye, and the value that
/// travels is always the normalised one.
String formatSaudiPhone(String e164) {
  if (!e164.startsWith('+966') || e164.length != 13) return e164;
  final String n = e164.substring(4);
  return '+966 ${n.substring(0, 2)} ${n.substring(2, 5)} ${n.substring(5)}';
}

/// [formatSaudiPhone] inside an LTR isolate, for a number sitting in Arabic text.
///
/// The leading `+` is a neutral character, so in an RTL paragraph the bidi
/// algorithm hands it to the surrounding direction and the number renders as
/// `966 51 234 5678+` - which a driver reading it out to a dispatcher gets
/// wrong. The isolate is two invisible code points, so the string still copies
/// and still measures as the number itself.
///
/// Use this wherever the number is laid out by a `Text` whose direction is the
/// page's. Where the direction is already forced to LTR, [formatSaudiPhone] is
/// enough.
String formatSaudiPhoneLtr(String e164) =>
    '\u2066${formatSaudiPhone(e164)}\u2069';

/// The number a `tel:` link needs. Dialers want digits and a plus, nothing else.
String dialable(String phone) => stripPhoneSeparators(phone);
