import 'dart:math';

/// A key for one *attempt* at a delivery step, held across every retry of it.
///
/// The word "attempt" is the whole design, and it is why this is not minted
/// inside the repository. A fresh key on every call would be no key at all for
/// the one case the header exists for: the driver taps "تم التوصيل" on a stairwell
/// signal, the reply is lost on the way back, and the tap is repeated. Without a
/// stable key the second request is a different request, and the server - which
/// has already committed the first - answers that the order cannot be delivered
/// twice. The driver reads a refusal for something that worked.
///
/// So the key belongs to the intention, not the packet. [OrdersController] mints
/// one when the driver first presses the button, keeps it while the failure is
/// one worth retrying, and throws it away once the step has landed or been
/// refused outright.
///
/// Version 4 UUID shape, from [Random.secure]. It is not a secret and does not
/// need to be unguessable; it needs to not collide with another handset's key on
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
