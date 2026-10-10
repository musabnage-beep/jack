import 'json.dart';

/// How a driver reaches a human.
///
/// Every field is nullable and the screen renders only what came back. There is
/// no fallback anywhere in this file, and that is the point rather than an
/// omission: a default number in a Flutter widget rings somebody's desk in a
/// company that may no longer run this store, and a `wa.me` link assembled from
/// a plausible-looking string opens a chat with a stranger.
///
/// A driver who is told "لا توجد قناة دعم مُعدّة" has learnt something true and
/// will phone their branch. A driver shown a placeholder has learnt something
/// false and will wait for an answer that is not coming.
class SupportChannels {
  const SupportChannels({
    required this.phone,
    required this.whatsappUrl,
    required this.email,
    required this.hoursAr,
  });

  /// Dialable as it stands. The server sends E.164.
  final String? phone;

  /// A complete `https://wa.me/...` URL, built on the server.
  ///
  /// Not a phone number this app turns into a link. Two apps assembling the
  /// same number into a URL is a URL that is wrong in one of them, and the one
  /// it is wrong in opens WhatsApp onto an error rather than failing visibly.
  final String? whatsappUrl;

  final String? email;

  /// Free text such as "٨ص - ١٢م، كل يوم".
  final String? hoursAr;

  /// True when the store has configured nothing at all. A correct answer, not a
  /// failure - and one the screen has to say out loud.
  bool get isEmpty =>
      phone == null && whatsappUrl == null && email == null && hoursAr == null;

  factory SupportChannels.fromJson(Map<String, Object?> json) =>
      SupportChannels(
        phone: _text(json.strOrNull('phone')),
        whatsappUrl: _text(json.strOrNull('whatsappUrl')),
        email: _text(json.strOrNull('email')),
        hoursAr: _text(json.strOrNull('hoursAr')),
      );

  /// An empty string is as unconfigured as a missing key. The server already
  /// collapses both to null; this repeats it so that a hand-written row or an
  /// older build of the API cannot put a blank button on the screen.
  static String? _text(String? value) {
    final String? trimmed = value?.trim();
    return (trimmed == null || trimmed.isEmpty) ? null : trimmed;
  }
}
