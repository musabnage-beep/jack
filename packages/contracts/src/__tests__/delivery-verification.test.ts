import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '../errors.js';
import {
  DELIVERY_CODE_LENGTH,
  DELIVERY_CODE_MAX_ATTEMPTS,
  DELIVERY_CODE_RESEND_COOLDOWN_MS,
  DELIVERY_CODE_TTL_MS,
  mayReissueDeliveryCode,
  reissueWaitSeconds,
  verifyDeliveryCode,
  type DeliveryCodeState,
} from '../delivery-verification.js';

const NOW = new Date('2026-03-01T12:00:00.000Z');

/** A live code, half an hour from expiry, nobody has guessed at yet. */
function live(overrides: Partial<DeliveryCodeState> = {}): DeliveryCodeState {
  return {
    issued: '4071',
    expiresAt: new Date(NOW.getTime() + DELIVERY_CODE_TTL_MS),
    attempts: 0,
    ...overrides,
  };
}

describe('the shape of a delivery code', () => {
  it('is short enough to say through a security door', () => {
    // Deliberately shorter than a login code. Changing this is a product
    // decision about doorsteps, not a security upgrade: the guessing budget is
    // the attempt cap, not the digit count.
    expect(DELIVERY_CODE_LENGTH).toBe(4);
  });

  it('lives long enough for a lift and a wrong floor, and no longer', () => {
    expect(DELIVERY_CODE_TTL_MS).toBe(30 * 60_000);
  });

  it('caps guessing twice over, by attempts and by clock', () => {
    // Either defence alone is not one. Five attempts with free reissues is ten
    // thousand guesses; a cooldown with unlimited attempts is ten thousand
    // guesses against a single code. Both together make the four digits hold.
    expect(DELIVERY_CODE_MAX_ATTEMPTS).toBe(5);
    expect(DELIVERY_CODE_RESEND_COOLDOWN_MS).toBe(60_000);
  });
});

describe('verifying the code the customer read out', () => {
  it('opens the delivery for the code that was issued', () => {
    expect(verifyDeliveryCode({ state: live(), submitted: '4071', now: NOW })).toEqual({
      ok: true,
    });
  });

  it('refuses a wrong code and says how many guesses are left', () => {
    const verdict = verifyDeliveryCode({ state: live(), submitted: '4072', now: NOW });

    expect(verdict).toMatchObject({ ok: false, code: ERROR_CODES.OTP_INVALID });
    // The count is in the message because a driver at a door needs to know
    // whether to try again or ask for a new code, and four is not one.
    expect(verdict.ok === false && verdict.message).toContain('4 attempts left');
  });

  it('warns on the last attempt instead of counting down to zero', () => {
    const verdict = verifyDeliveryCode({
      state: live({ attempts: DELIVERY_CODE_MAX_ATTEMPTS - 1 }),
      submitted: '0000',
      now: NOW,
    });

    expect(verdict.ok === false && verdict.message).toContain('last attempt');
    expect(verdict.ok === false && verdict.message).not.toContain('0 attempts');
  });

  it('refuses the right code once the window has shut', () => {
    // The code is about one visit. A correct code accepted an hour later is a
    // delivery closed from somewhere that is no longer the doorstep.
    const verdict = verifyDeliveryCode({
      state: live({ expiresAt: new Date(NOW.getTime() - 1) }),
      submitted: '4071',
      now: NOW,
    });

    expect(verdict).toMatchObject({ ok: false, code: ERROR_CODES.OTP_EXPIRED });
  });

  it('treats the expiry instant as already past', () => {
    // A code good "for thirty minutes" is not good at thirty minutes and one
    // millisecond, and the boundary is where an off-by-one would hide.
    const expiresAt = new Date(NOW.getTime() + DELIVERY_CODE_TTL_MS);
    const atExpiry = new Date(expiresAt.getTime());

    expect(
      verifyDeliveryCode({ state: live({ expiresAt }), submitted: '4071', now: atExpiry }),
    ).toMatchObject({ ok: false, code: ERROR_CODES.OTP_EXPIRED });
    expect(
      verifyDeliveryCode({
        state: live({ expiresAt }),
        submitted: '4071',
        now: new Date(expiresAt.getTime() - 1),
      }),
    ).toEqual({ ok: true });
  });

  it('reads the clock before the attempt budget', () => {
    // Both are spent. The answer must be the expiry, because "too many
    // attempts" sends a driver hunting for a mistake they did not make - they
    // ran out of time, and the fix is a new code either way.
    const verdict = verifyDeliveryCode({
      state: live({
        expiresAt: new Date(NOW.getTime() - 1),
        attempts: DELIVERY_CODE_MAX_ATTEMPTS,
      }),
      submitted: '4071',
      now: NOW,
    });

    expect(verdict).toMatchObject({ ok: false, code: ERROR_CODES.OTP_EXPIRED });
  });

  it('closes the code after the last wrong guess, even for the right code', () => {
    // This is what makes the cap a cap. If the correct code still opened the
    // delivery on the sixth try, five attempts would mean "five hints".
    const verdict = verifyDeliveryCode({
      state: live({ attempts: DELIVERY_CODE_MAX_ATTEMPTS }),
      submitted: '4071',
      now: NOW,
    });

    expect(verdict).toMatchObject({ ok: false, code: ERROR_CODES.OTP_TOO_MANY_ATTEMPTS });
  });

  it('refuses when no code has been issued, rather than letting anything through', () => {
    // The default state of a delivery row is no code. A comparison against null
    // that happened to pass would be a delivery completed from the car park.
    expect(
      verifyDeliveryCode({
        state: live({ issued: null, expiresAt: null }),
        submitted: '',
        now: NOW,
      }),
    ).toMatchObject({ ok: false, code: ERROR_CODES.OTP_INVALID });
    expect(
      verifyDeliveryCode({
        state: live({ issued: null, expiresAt: null }),
        submitted: '0000',
        now: NOW,
      }),
    ).toMatchObject({ ok: false, code: ERROR_CODES.OTP_INVALID });
  });

  it('does not accept a prefix of the code, or the code with padding', () => {
    // A length-insensitive compare would turn four digits into one.
    for (const submitted of ['407', '40710', ' 4071', '4071 ', '']) {
      expect(verifyDeliveryCode({ state: live(), submitted, now: NOW })).toMatchObject({
        ok: false,
        code: ERROR_CODES.OTP_INVALID,
      });
    }
  });

  it('is pure, so a refusal never quietly spends anything', () => {
    // The caller owns both effects - counting a failure and recording a success
    // - because the two have to be written in different places: the count must
    // survive the refusal it accompanies, and the success must commit with the
    // transition. A function that mutated here could not give them both.
    const state = live();
    verifyDeliveryCode({ state, submitted: '9999', now: NOW });
    verifyDeliveryCode({ state, submitted: '4071', now: NOW });

    expect(state).toEqual(live());
  });
});

describe('asking for a fresh code', () => {
  it('refuses inside the cooldown and allows it on the boundary', () => {
    const issuedAt = NOW;

    expect(
      mayReissueDeliveryCode({
        issuedAt,
        now: new Date(issuedAt.getTime() + DELIVERY_CODE_RESEND_COOLDOWN_MS - 1),
      }),
    ).toBe(false);
    expect(
      mayReissueDeliveryCode({
        issuedAt,
        now: new Date(issuedAt.getTime() + DELIVERY_CODE_RESEND_COOLDOWN_MS),
      }),
    ).toBe(true);
  });

  it('rounds the wait up, so the message never says zero while refusing', () => {
    // A driver told "wait 0 seconds" and then refused presses the button again
    // immediately and concludes the app is broken.
    const issuedAt = NOW;
    const almost = new Date(issuedAt.getTime() + DELIVERY_CODE_RESEND_COOLDOWN_MS - 1);

    expect(mayReissueDeliveryCode({ issuedAt, now: almost })).toBe(false);
    expect(reissueWaitSeconds({ issuedAt, now: almost })).toBe(1);
  });

  it('never reports a negative wait once the cooldown has passed', () => {
    expect(reissueWaitSeconds({ issuedAt: NOW, now: new Date(NOW.getTime() + 10 * 60_000) })).toBe(
      0,
    );
  });

  it('takes the issue time rather than the code, so "no code yet" cannot wait', () => {
    // A caller holding no previous code is not asking this question. Phrasing
    // the parameter as a nullable code would have let a first issue be refused
    // by a cooldown measured from the epoch.
    expect(mayReissueDeliveryCode).toHaveLength(1);
    expect(mayReissueDeliveryCode({ issuedAt: new Date(0), now: NOW })).toBe(true);
  });
});
