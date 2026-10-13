/// The shape of the code a customer reads out at their own front door.
///
/// Mirrors `packages/contracts/src/delivery-verification.ts`, which is where the
/// reasoning lives - why four digits and not six, why the code is not hashed, and
/// why the handover needs a witness at all. Only the length is here, because the
/// length is the only part of that file this app is entitled to know.
///
/// Everything else about a code is the server's: whether it has expired, how many
/// guesses are left, and above all what it is. This app never holds the answer it
/// is asking the driver to type, which is the whole point of asking.
const int kDeliveryCodeLength = 4;

/// Whether the driver has typed enough digits to be worth submitting.
///
/// A length check and nothing more. It stops a half-typed code from spending one
/// of five attempts; it cannot and must not say whether the code is right.
bool isCompleteDeliveryCode(String typed) =>
    typed.length == kDeliveryCodeLength;
