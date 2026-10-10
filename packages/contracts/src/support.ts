/**
 * How a driver reaches a human, read from configuration and nowhere else.
 *
 * Every channel here is nullable and the apps are required to render only what
 * came back. That is the whole design: a hard-coded number in a Flutter widget
 * is a number that rings somebody's desk in a company that no longer runs this
 * store, and a `wa.me` link built from a plausible-looking string opens a chat
 * with a stranger. A driver who taps الدعم والمساعدة and is told "لا توجد قناة
 * دعم مُعدّة" has learnt something true and will phone the branch; a driver who
 * taps a placeholder has learnt something false and will wait.
 *
 * So there are no defaults in this file. `supportChannels` returns nulls for a
 * store that has configured nothing, and that is a correct answer rather than a
 * degraded one.
 */

/**
 * The settings rows these channels live in.
 *
 * Named here rather than in the API so that the admin screen that writes a row,
 * the endpoint that reads it and the test that asserts it all spell the key the
 * same way. A typo in one of three places is a support number that silently
 * stops existing.
 */
export const SUPPORT_SETTING_KEYS = {
  phone: 'support.phone',
  whatsapp: 'support.whatsapp',
  email: 'support.email',
  hours: 'support.hours_ar',
} as const;

export type SupportChannelsDto = {
  /** E.164, ready to dial. Null when the store has not configured one. */
  phone: string | null;
  /** A `https://wa.me/...` URL built here, never assembled in an app. */
  whatsappUrl: string | null;
  email: string | null;
  /** Free text such as "٨ص - ١٢م، كل يوم". Null rather than "٢٤/٧" by default. */
  hoursAr: string | null;
};

/**
 * Reads the four support rows out of the settings store.
 *
 * Takes a plain map rather than the settings service so it can be asserted
 * directly, and so the API and the public settings endpoint cannot disagree
 * about what counts as configured. A value that is not a non-empty string -
 * absent row, `null`, `""`, a number somebody typed - is `null` here. There is
 * deliberately no attempt to repair a malformed number: a phone number this
 * function guessed at is the fake number the brief forbids.
 */
export function supportChannels(values: ReadonlyMap<string, unknown>): SupportChannelsDto {
  const phone = text(values.get(SUPPORT_SETTING_KEYS.phone));
  const whatsapp = text(values.get(SUPPORT_SETTING_KEYS.whatsapp));

  return {
    phone,
    whatsappUrl: whatsappUrl(whatsapp),
    email: text(values.get(SUPPORT_SETTING_KEYS.email)),
    hoursAr: text(values.get(SUPPORT_SETTING_KEYS.hours)),
  };
}

/**
 * The link, or nothing.
 *
 * `wa.me` wants bare digits with a country code and no `+`, which is the one
 * transformation worth doing here because getting it wrong produces a URL that
 * opens WhatsApp onto an error rather than failing visibly. Anything that is not
 * a plausible international number after the punctuation is stripped returns
 * null, so a store that typed a landline into this row gets no WhatsApp button
 * instead of a broken one.
 */
function whatsappUrl(raw: string | null): string | null {
  if (raw === null) return null;

  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) return null;

  return `https://wa.me/${digits}`;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
