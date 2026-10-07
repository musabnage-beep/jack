import { formatHalalas } from '@jack/contracts';

/**
 * Display helpers.
 *
 * The store runs on Riyadh time, and a server rendering in UTC would otherwise
 * put a 1am order on the wrong day for the person reading the screen. The zone
 * is therefore stated explicitly everywhere rather than inherited from whatever
 * machine happens to render.
 */

const TIME_ZONE = 'Asia/Riyadh';
const LOCALE = 'ar-SA';

export function money(halalas: number): string {
  return formatHalalas(halalas, 'ar');
}

export function dateTime(iso: string): string {
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function timeOnly(iso: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export function dateOnly(iso: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, dateStyle: 'medium' }).format(
    new Date(iso),
  );
}

/**
 * "منذ ٧ دقائق" and the like.
 *
 * How long an order has been waiting is the number an employee actually acts on,
 * and it is far easier to judge than a wall-clock time.
 */
export function relativeTime(iso: string, now = Date.now()): string {
  const elapsedMinutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  const formatter = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

  if (Math.abs(elapsedMinutes) < 60) return formatter.format(-elapsedMinutes, 'minute');

  const hours = Math.round(elapsedMinutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(-hours, 'hour');

  return formatter.format(-Math.round(hours / 24), 'day');
}

/** Minutes elapsed since a timestamp, for deciding whether an order is overdue. */
export function minutesSince(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

export function integer(value: number): string {
  return new Intl.NumberFormat(LOCALE).format(value);
}

const DAY_MS = 86_400_000;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * The instant a Riyadh day began, as an ISO string the API will accept.
 *
 * A report asked for "today" has to mean the shift the employee is standing in,
 * not the UTC day: at 1am Riyadh those differ, and the branch would be shown an
 * empty report on a morning it had already sold. Riyadh is UTC+3 year round -
 * the Kingdom observes no daylight saving - so this offset is a constant.
 */
export function riyadhDayStart(daysAgo = 0, now = Date.now()): string {
  const today = Math.floor((now + RIYADH_OFFSET_MS) / DAY_MS) * DAY_MS - RIYADH_OFFSET_MS;
  return new Date(today - daysAgo * DAY_MS).toISOString();
}

/**
 * A `datetime-local` value read as Riyadh wall-clock time.
 *
 * The box shows no zone, and the person typing into it means the time on the
 * store's clock. Letting the runtime interpret it would date a campaign by
 * whatever zone the server happens to run in - three hours out, and on the wrong
 * day either side of midnight. Returns `null` for anything unparseable, which
 * the caller reports against the field rather than sending on.
 */
export function riyadhInputToIso(local: string): string | null {
  // A step-less `datetime-local` yields "YYYY-MM-DDTHH:mm"; some browsers add seconds.
  const parsed = new Date(`${local.length === 16 ? `${local}:00` : local}+03:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The inverse, for filling a `datetime-local` box from a stored instant. */
export function isoToRiyadhInput(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + RIYADH_OFFSET_MS);
  return Number.isNaN(shifted.getTime()) ? '' : shifted.toISOString().slice(0, 16);
}
