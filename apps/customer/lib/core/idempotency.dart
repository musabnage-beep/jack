import 'dart:math';

/// A key for one *attempt* at a write that must not happen twice.
///
/// The word "attempt" is the whole design. A key minted inside the repository
/// would be new on every call, so the retry after a timeout - the exact case the
/// header exists for - would place a second order. So the screen mints one when
/// the customer first presses the button, holds it across every retry of that
/// press, and throws it away only when the request would be a genuinely
/// different order.
///
/// Version 4 UUID shape, from [Random.secure]. It is not a secret and does not
/// need to be unguessable; it needs to not collide with another device's key on
/// the server's idempotency table, and 122 random bits does that.
String newIdempotencyKey() {
  final Random random = Random.secure();
  final List<int> bytes = List<int>.generate(16, (_) => random.nextInt(256));

  // Version 4, variant 1 - so the value is a well-formed UUID rather than 32
  // random hex digits that merely look like one.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  final String hex = bytes
      .map((int byte) => byte.toRadixString(16).padLeft(2, '0'))
      .join();

  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}
