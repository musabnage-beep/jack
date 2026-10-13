/**
 * The code a customer reads out at their own front door.
 *
 * This exists for one failure the rest of the delivery leg cannot catch. Every
 * other step is a claim about where a driver is, and the worst a wrong one does
 * is misdate a timestamp. `delivered` is different: it ends the order, stops the
 * customer's map, closes the branch's open-order list and, on a cash order,
 * asserts that money changed hands. A driver who taps it from the car park has
 * told the whole system something false about the only moment that matters, and
 * nothing downstream will ever contradict them.
 *
 * So the handover needs a witness, and the only witness present is the customer.
 * The code is theirs, it is shown to them and nobody else, and the driver cannot
 * complete the delivery without being told it.
 *
 * ## Why proximity is not the check
 *
 * A GPS fix at the door proves the phone is at the door. It does not prove the
 * bag left the driver's hand, and it is trivially wrong in both directions: a
 * flat in a tower block reads as fifty metres out, and a driver standing in the
 * lobby of the right building has not delivered anything. The code is evidence
 * about the handover; a coordinate is evidence about a phone. The position is
 * still *recorded* alongside the code, because it is worth having in an argument
 * two weeks later - it is simply not what grants the transition.
 *
 * ## Why the code is stored as it is typed
 *
 * It is not hashed, and that is a decision rather than an omission. Hashing
 * protects a secret from somebody who has read the database and cannot guess it;
 * four digits behind any hash is guessed in microseconds, so a hash here would
 * buy nothing while costing the one thing the feature needs - the customer has
 * to be able to *see* their code, and a hash cannot be shown to them.
 *
 * What actually protects the handover is written down instead: the code is
 * readable only by the authenticated customer who owns the order, it never
 * appears in the driver's or the branch's view of that order, it dies with the
 * visit, and wrong guesses are counted and capped. Those are the defences; the
 * hash would have been the appearance of one.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';

/**
 * Four digits, not six.
 *
 * Six is right for a login code, which is read off one screen and typed into
 * another by one person. This one is spoken aloud across a doorstep, often
 * through a closed security door, often by somebody holding a bag in the other
 * hand. Every extra digit is another chance to mishear, and a mishearing spends
 * one of five attempts.
 *
 * The entropy that is lost does not protect anything: guessing is capped at
 * `DELIVERY_CODE_MAX_ATTEMPTS` against a code that lives for half an hour, so
 * the attacker's budget is five tries in ten thousand either way, and six digits
 * would only have made it five in a million of a thing nobody is attacking
 * remotely.
 */
export const DELIVERY_CODE_LENGTH = 4;

/**
 * How long a code stays good for, from the moment the driver reports arriving.
 *
 * Long enough for a lift, a wrong floor and a phone call; short enough that the
 * code on a customer's screen is about the van outside and not about last
 * Tuesday. A driver who runs past it asks for another one rather than being
 * stuck - see `DELIVERY_CODE_RESEND_COOLDOWN_MS`.
 */
export const DELIVERY_CODE_TTL_MS = 30 * 60_000;

/** Wrong guesses allowed before the code is dead and a new one is needed. */
export const DELIVERY_CODE_MAX_ATTEMPTS = 5;

/**
 * How long a driver must wait before asking for a fresh code.
 *
 * The cooldown is the brute-force defence that the attempt cap alone is not. A
 * driver who could reissue freely would have five guesses, then five more, then
 * five more, against a four-digit space; at one new code a minute those ten
 * thousand possibilities take days of standing in the street.
 */
export const DELIVERY_CODE_RESEND_COOLDOWN_MS = 60_000;

export type DeliveryCodeVerdict = { ok: true } | { ok: false; code: ErrorCode; message: string };

/** The state of the code as the delivery row holds it. */
export type DeliveryCodeState = {
  /** The code issued for this visit, or null if none has been. */
  issued: string | null;
  expiresAt: Date | null;
  attempts: number;
};

/**
 * Whether a submitted code opens the delivery.
 *
 * Pure, so the whole matrix - no code, expired, exhausted, wrong, right - is a
 * table test with no database and no clock. The caller owns the two effects this
 * cannot have: counting the failure and recording the success.
 *
 * The order of the checks is the order of the truths. Expiry is read before the
 * attempt budget because a code nobody guessed at and a code five people guessed
 * at are equally dead once the window shuts, and "too many attempts" would send
 * a driver looking for a mistake they did not make. The comparison itself comes
 * last, so a submission against a code that is already finished never reaches it
 * and therefore never costs an attempt.
 */
export function verifyDeliveryCode(params: {
  state: DeliveryCodeState;
  submitted: string;
  now: Date;
}): DeliveryCodeVerdict {
  const { state, submitted, now } = params;

  if (state.issued === null || state.expiresAt === null) {
    return {
      ok: false,
      code: ERROR_CODES.OTP_INVALID,
      message: 'No delivery code has been issued for this order yet.',
    };
  }

  if (state.expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      code: ERROR_CODES.OTP_EXPIRED,
      message: 'That delivery code has expired. Ask for a new one.',
    };
  }

  if (state.attempts >= DELIVERY_CODE_MAX_ATTEMPTS) {
    return {
      ok: false,
      code: ERROR_CODES.OTP_TOO_MANY_ATTEMPTS,
      message: 'Too many incorrect codes. Ask for a new one.',
    };
  }

  if (!codesMatch(state.issued, submitted)) {
    const left = DELIVERY_CODE_MAX_ATTEMPTS - state.attempts - 1;
    return {
      ok: false,
      code: ERROR_CODES.OTP_INVALID,
      message:
        left === 0
          ? 'That code is not correct, and it was the last attempt. Ask for a new one.'
          : `That code is not correct. ${String(left)} attempts left.`,
    };
  }

  return { ok: true };
}

/**
 * Whether enough time has passed since the last code to issue another.
 *
 * Takes the moment a code was issued rather than "the code, if any", so a caller
 * holding no previous code is not asking this question at all - and cannot
 * accidentally ask it in a way that answers "wait".
 */
export function mayReissueDeliveryCode(params: { issuedAt: Date; now: Date }): boolean {
  return params.now.getTime() - params.issuedAt.getTime() >= DELIVERY_CODE_RESEND_COOLDOWN_MS;
}

/** Seconds still to wait, for the message that tells a driver to hold on. */
export function reissueWaitSeconds(params: { issuedAt: Date; now: Date }): number {
  const elapsed = params.now.getTime() - params.issuedAt.getTime();
  return Math.max(0, Math.ceil((DELIVERY_CODE_RESEND_COOLDOWN_MS - elapsed) / 1000));
}

/**
 * Constant-time string comparison.
 *
 * `node:crypto` is not available here - this module is also bundled for the
 * browser - so the loop is written out. It is of little practical consequence
 * against a four-digit code with five attempts, and it is here anyway because
 * the alternative is a comparison that leaks how much of the code was right, and
 * there is no reason to write that down.
 */
function codesMatch(expected: string, submitted: string): boolean {
  if (expected.length !== submitted.length) return false;

  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ submitted.charCodeAt(index);
  }
  return difference === 0;
}
