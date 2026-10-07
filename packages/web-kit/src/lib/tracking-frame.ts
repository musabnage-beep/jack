import type { OrderTrackingDto } from '@jack/contracts';

/**
 * One message on a dashboard's tracking stream.
 *
 * Deliberately not the socket's own events. A browser that had to apply
 * `driver.location.updated`, `delivery.tracking.started` and
 * `delivery.tracking.stopped` in the right order would be a second copy of the
 * reducer that already runs on the Next server - and the one place the two
 * copies disagreed would be a marker left on a map after a delivery finished.
 * So the server folds every event into the whole `OrderTrackingDto` and sends
 * that, and the browser's job is to draw the last frame it was given.
 *
 * `link` is separate because it answers a different question. "The driver has
 * not moved" and "this page stopped receiving" look identical on screen, and
 * only one of them is worth walking over to the dispatcher about.
 */
export type TrackingFrame =
  { kind: 'tracking'; tracking: OrderTrackingDto } | { kind: 'link'; connected: boolean };

/**
 * Reads one frame off the wire, or null.
 *
 * Null rather than a throw: a frame that does not parse is one lost update on a
 * stream that sends another within seconds, and tearing the panel down over it
 * would replace a stale number with no number at all.
 */
export function readTrackingFrame(raw: string): TrackingFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) return null;
  const frame = parsed as Record<string, unknown>;

  if (frame['kind'] === 'link') {
    const connected = frame['connected'];
    return typeof connected === 'boolean' ? { kind: 'link', connected } : null;
  }

  if (frame['kind'] === 'tracking') {
    const tracking = frame['tracking'];
    if (typeof tracking !== 'object' || tracking === null) return null;

    // One field is checked rather than all of them, and it is the one the panel
    // branches on. The stream's other end is this same package; the guard is
    // here to reject a truncated frame, not to re-validate the API.
    const shape = tracking as Record<string, unknown>;
    if (typeof shape['isTracking'] !== 'boolean') return null;

    return { kind: 'tracking', tracking: tracking as OrderTrackingDto };
  }

  return null;
}
