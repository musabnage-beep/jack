import { describe, expect, it } from 'vitest';

import { readTrackingFrame } from '../tracking-frame';

/**
 * The browser's end of the tracking stream.
 *
 * The frames come from this same package, so this is not re-validating the API.
 * What it is protecting against is a half-written frame - a stream cut mid-chunk
 * by a proxy, a reconnect that replays a partial line - being applied to a panel
 * that a dispatcher is reading a driver's position off. A bad frame must be one
 * lost update, never a wrong one and never a crash.
 */
describe('readTrackingFrame', () => {
  const tracking = {
    orderId: 'ord_1',
    isTracking: true,
    driverName: 'محمد',
    location: {
      latitude: 18.2164,
      longitude: 42.5053,
      heading: null,
      speed: null,
      recordedAt: '2026-03-14T09:00:00.000Z',
    },
    staleAfterMs: 90_000,
  };

  it('reads a tracking frame whole', () => {
    const frame = readTrackingFrame(JSON.stringify({ kind: 'tracking', tracking }));

    expect(frame).toStrictEqual({ kind: 'tracking', tracking });
  });

  it('reads the link frame, both ways round', () => {
    expect(readTrackingFrame('{"kind":"link","connected":true}')).toStrictEqual({
      kind: 'link',
      connected: true,
    });
    expect(readTrackingFrame('{"kind":"link","connected":false}')).toStrictEqual({
      kind: 'link',
      connected: false,
    });
  });

  it('returns null rather than throwing on anything it cannot read', () => {
    // Each of these is a plausible shape off a cut or confused stream, and none
    // of them may take the panel down with it.
    expect(readTrackingFrame('')).toBeNull();
    expect(readTrackingFrame('{"kind":"tracking","trac')).toBeNull();
    expect(readTrackingFrame('null')).toBeNull();
    expect(readTrackingFrame('"tracking"')).toBeNull();
    expect(readTrackingFrame('[]')).toBeNull();
    expect(readTrackingFrame('{"kind":"weather"}')).toBeNull();
  });

  it('rejects a link frame whose connectedness is missing or not a boolean', () => {
    // `connected` is what draws the "the stream dropped" warning. A frame that
    // left it out would read as falsy and accuse the server of a fault that the
    // frame itself never reported.
    expect(readTrackingFrame('{"kind":"link"}')).toBeNull();
    expect(readTrackingFrame('{"kind":"link","connected":"yes"}')).toBeNull();
    expect(readTrackingFrame('{"kind":"link","connected":null}')).toBeNull();
  });

  it('rejects a tracking frame with no `isTracking` on it', () => {
    // The one field the panel branches on. Missing, it would be read as "the
    // window has shut" and a live delivery's map would vanish off the screen.
    expect(readTrackingFrame(JSON.stringify({ kind: 'tracking' }))).toBeNull();
    expect(readTrackingFrame(JSON.stringify({ kind: 'tracking', tracking: null }))).toBeNull();
    expect(
      readTrackingFrame(JSON.stringify({ kind: 'tracking', tracking: { orderId: 'ord_1' } })),
    ).toBeNull();
    expect(
      readTrackingFrame(
        JSON.stringify({ kind: 'tracking', tracking: { ...tracking, isTracking: 'true' } }),
      ),
    ).toBeNull();
  });

  it('keeps a closing frame, which is the one that hides the map', () => {
    const frame = readTrackingFrame(
      JSON.stringify({
        kind: 'tracking',
        tracking: { ...tracking, isTracking: false, location: null },
      }),
    );

    expect(frame?.kind).toBe('tracking');
    expect(frame?.kind === 'tracking' && frame.tracking.isTracking).toBe(false);
  });
});
