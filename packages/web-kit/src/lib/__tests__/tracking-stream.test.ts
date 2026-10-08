import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderTrackingDto } from '@jack/contracts';

import { readTrackingFrame } from '../tracking-frame';
import type { TrackingFrame } from '../tracking-frame';

/**
 * The bridge between the API's socket and a dashboard's browser.
 *
 * Everything asserted here is something a person would otherwise find out by
 * reading a wrong number off a screen: a marker walking backwards because a
 * phone flushed a queue out of order, a map left on a delivered order, a panel
 * that says "live" while the socket behind it is shut. The socket is faked
 * because none of those failures are socket.io's - they are this reducer's.
 */

const harness = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  type FakeSocket = {
    url: string;
    token: unknown;
    sent: { event: string; body: unknown }[];
    closed: boolean;
    on: (event: string, listener: Listener) => FakeSocket;
    emit: (event: string, body: unknown, ack?: (answer: unknown) => void) => FakeSocket;
    close: () => void;
    /** Delivers a server-sent event to whatever the bridge registered for it. */
    fire: (event: string, payload?: unknown) => void;
    /** Answers the acknowledgement callback the bridge passed with an emit. */
    answer: (event: string, value: unknown) => void;
  };

  const sockets: FakeSocket[] = [];

  function open(url: string, options: { auth?: { token?: unknown } }): FakeSocket {
    const listeners = new Map<string, Listener[]>();
    const acks = new Map<string, (answer: unknown) => void>();

    const socket: FakeSocket = {
      url,
      token: options.auth?.token,
      sent: [],
      closed: false,
      on(event, listener) {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        return socket;
      },
      emit(event, body, ack) {
        socket.sent.push({ event, body });
        if (ack !== undefined) acks.set(event, ack);
        return socket;
      },
      close() {
        socket.closed = true;
      },
      fire(event, payload) {
        for (const listener of listeners.get(event) ?? []) listener(payload);
      },
      answer(event, value) {
        acks.get(event)?.(value);
      },
    };

    sockets.push(socket);
    return socket;
  }

  return { sockets, open };
});

vi.mock('socket.io-client', () => ({
  io: (url: string, options: { auth?: { token?: unknown } }) => harness.open(url, options),
}));

const { trackingStream } = await import('../tracking-stream');

const ORDER = 'ord_1';
const NOW = Date.parse('2026-03-14T09:00:00.000Z');

/** Far enough out that the token deadline never fires during a test. */
const HOUR = 60 * 60_000;

function fix(recordedAt: string, latitude = 18.2164): OrderTrackingDto['location'] {
  return { latitude, longitude: 42.5053, heading: null, speed: null, recordedAt };
}

function snapshot(over: Partial<OrderTrackingDto> = {}): OrderTrackingDto {
  return {
    orderId: ORDER,
    isTracking: true,
    driverName: 'محمد',
    location: fix('2026-03-14T08:59:00.000Z'),
    destination: { latitude: 18.2289, longitude: 42.5012 },
    // These tests are about the socket-to-SSE bridge, not about routing, so the
    // default is the honest "nobody has priced this journey" rather than a route.
    route: { available: false, reason: 'provider_unavailable' },
    staleAfterMs: 90_000,
    ...over,
  };
}

const decoder = new TextDecoder();

const abandoned: AbortController[] = [];

type Watcher = {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  abort: AbortController;
  /** The socket the bridge opened, if it opened one at all. */
  socket: (typeof harness.sockets)[number] | undefined;
  /** The next frame on the wire, or `'done'` once the stream has ended. */
  next: () => Promise<TrackingFrame | 'done'>;
};

function watch(initial: OrderTrackingDto, expiresAt = NOW + HOUR): Watcher {
  const abort = new AbortController();
  abandoned.push(abort);

  const stream = trackingStream({
    accessToken: 'tok_abc',
    expiresAt,
    orderId: ORDER,
    snapshot: initial,
    signal: abort.signal,
    now: NOW,
  });

  const reader = stream.getReader();

  return {
    reader,
    abort,
    socket: harness.sockets[0],
    async next() {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return 'done';
        const text = decoder.decode(value);
        // Heartbeat comments keep proxies from closing an idle stream; they are
        // not frames and the browser never sees them as messages.
        if (!text.startsWith('data: ')) continue;
        const frame = readTrackingFrame(text.slice('data: '.length).trimEnd());
        if (frame !== null) return frame;
      }
    },
  };
}

/** Opens a stream and gets it as far as a connected, accepted watch. */
async function connected(initial: OrderTrackingDto = snapshot()): Promise<Watcher> {
  const view = watch(initial);
  await view.next(); // the snapshot frame
  view.socket?.fire('connect');
  await view.next(); // the link frame
  view.socket?.answer('order.watch', { ok: true, orderId: ORDER });
  return view;
}

beforeEach(() => {
  vi.stubEnv('API_URL', 'http://api.internal:4000/api/v1');
  harness.sockets.length = 0;
});

afterEach(() => {
  for (const controller of abandoned) controller.abort();
  abandoned.length = 0;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('trackingStream', () => {
  it('sends what the page already knew before it connects to anything', async () => {
    // The panel is drawn from the REST read the route handler did. Waiting for
    // the socket would leave a dispatcher looking at an empty card for as long
    // as the handshake takes.
    const initial = snapshot();
    const view = watch(initial);

    await expect(view.next()).resolves.toStrictEqual({ kind: 'tracking', tracking: initial });
  });

  it('authenticates the socket with the token out of the cookie, at the API origin', async () => {
    const view = await connected();

    // The token travels in the handshake payload, never the query string, where
    // it would be written into every proxy log between here and the API.
    expect(view.socket?.token).toBe('tok_abc');
    expect(view.socket?.url).toBe('http://api.internal:4000/realtime');
  });

  it('asks to watch only the one order, and only once connected', async () => {
    const view = watch(snapshot());
    await view.next();

    expect(view.socket?.sent).toStrictEqual([]);

    view.socket?.fire('connect');

    expect(view.socket?.sent).toStrictEqual([{ event: 'order.watch', body: { orderId: ORDER } }]);
    await expect(view.next()).resolves.toStrictEqual({ kind: 'link', connected: true });
  });

  it('opens no socket at all for an order whose window has already shut', async () => {
    // A page loaded on a delivered order. One frame so the panel can hide
    // itself, then nothing - not a connection that would be refused anyway.
    const view = watch(snapshot({ isTracking: false, location: null }));

    await expect(view.next()).resolves.toMatchObject({ kind: 'tracking' });
    await expect(view.next()).resolves.toBe('done');
    expect(harness.sockets).toStrictEqual([]);
  });

  it('ends the stream when the server refuses the watch', async () => {
    // A refusal is an answer, not a dropped connection. Retrying it would be a
    // loop, and leaving the stream open would be a panel that never updates
    // while claiming to be connected.
    const view = watch(snapshot());
    await view.next();
    view.socket?.fire('connect');
    await view.next();

    view.socket?.answer('order.watch', { ok: false, reason: 'ORDER_NOT_FOUND' });

    await expect(view.next()).resolves.toBe('done');
    expect(view.socket?.closed).toBe(true);
  });

  it('moves the marker on a newer fix', async () => {
    const view = await connected();

    view.socket?.fire('driver.location.updated', {
      orderId: ORDER,
      location: fix('2026-03-14T09:00:30.000Z', 18.3),
    });

    await expect(view.next()).resolves.toStrictEqual({
      kind: 'tracking',
      tracking: snapshot({ location: fix('2026-03-14T09:00:30.000Z', 18.3) }),
    });
  });

  it('never walks the marker backwards on an older one', async () => {
    // A phone that lost signal in a tunnel flushes its queue on reconnect, and
    // nothing guarantees the order it arrives in. Applying the last packet
    // received rather than the last fix taken would drive the marker back down
    // a street the driver has already left.
    const view = await connected();

    view.socket?.fire('driver.location.updated', {
      orderId: ORDER,
      location: fix('2026-03-14T09:00:30.000Z', 18.3),
    });
    await view.next();

    view.socket?.fire('driver.location.updated', {
      orderId: ORDER,
      location: fix('2026-03-14T09:00:10.000Z', 18.25),
    });
    // Nothing was sent for the stale packet, so the next frame on the wire is
    // the one after it rather than the one it would have drawn.
    view.socket?.fire('driver.location.updated', {
      orderId: ORDER,
      location: fix('2026-03-14T09:01:00.000Z', 18.4),
    });

    await expect(view.next()).resolves.toStrictEqual({
      kind: 'tracking',
      tracking: snapshot({ location: fix('2026-03-14T09:01:00.000Z', 18.4) }),
    });
  });

  it("ignores another order's driver entirely", async () => {
    // The room should make this impossible. It is checked anyway because the
    // cost of being wrong is one customer shown another customer's driver.
    const view = await connected();

    view.socket?.fire('driver.location.updated', {
      orderId: 'ord_other',
      location: fix('2026-03-14T09:05:00.000Z', 19.9),
    });
    view.socket?.fire('delivery.tracking.stopped', {
      orderId: 'ord_other',
      reason: 'delivered',
      stoppedAt: '2026-03-14T09:05:00.000Z',
    });
    view.socket?.fire('driver.location.updated', {
      orderId: ORDER,
      location: fix('2026-03-14T09:06:00.000Z', 18.4),
    });

    await expect(view.next()).resolves.toStrictEqual({
      kind: 'tracking',
      tracking: snapshot({ location: fix('2026-03-14T09:06:00.000Z', 18.4) }),
    });
  });

  it('opens a fresh window on no position rather than the one on file', async () => {
    // `delivery.tracking.started` deliberately carries no fix. Keeping the old
    // one would open the map on a marker parked wherever the previous attempt
    // ended, which is a place this driver has never been.
    const view = await connected();

    view.socket?.fire('delivery.tracking.started', {
      orderId: ORDER,
      driverName: 'خالد',
      startedAt: '2026-03-14T09:02:00.000Z',
    });

    await expect(view.next()).resolves.toStrictEqual({
      kind: 'tracking',
      tracking: snapshot({ driverName: 'خالد', location: null }),
    });
  });

  it('hides the map and hangs up when the window closes', async () => {
    // The delivery is over. Leaving the stream open would have `EventSource`
    // reconnecting every few seconds for the rest of the day, and leaving the
    // position on it would be a driver's whereabouts published after the job.
    const view = await connected();

    view.socket?.fire('delivery.tracking.stopped', {
      orderId: ORDER,
      reason: 'delivered',
      stoppedAt: '2026-03-14T09:10:00.000Z',
    });

    await expect(view.next()).resolves.toStrictEqual({
      kind: 'tracking',
      tracking: snapshot({ isTracking: false, location: null }),
    });
    await expect(view.next()).resolves.toBe('done');
    expect(view.socket?.closed).toBe(true);
  });

  it('reports a dropped socket as a dropped socket', async () => {
    // "The driver has not moved" and "this bridge stopped receiving" look the
    // same on screen unless they are told apart, and only one of them is worth
    // ringing the driver about.
    const view = await connected();

    view.socket?.fire('disconnect');
    await expect(view.next()).resolves.toStrictEqual({ kind: 'link', connected: false });

    view.socket?.fire('connect_error');
    await expect(view.next()).resolves.toStrictEqual({ kind: 'link', connected: false });
  });

  it('leaves the room when the tab closes', async () => {
    // The request signal is the only notice a closed tab gives. Without this
    // the API would go on pushing a driver's position at a socket nobody is
    // reading, for as long as the process lives.
    const view = await connected();

    view.abort.abort();

    expect(view.socket?.sent.at(-1)).toStrictEqual({
      event: 'order.unwatch',
      body: { orderId: ORDER },
    });
    expect(view.socket?.closed).toBe(true);
  });

  it('ends itself before the token it opened with expires', () => {
    // Deliberately mortal. The stream is capped at the life of its token, and
    // when it ends `EventSource` reconnects through the session middleware,
    // which refreshes the cookie - so a socket is never left holding a bearer
    // token the API has stopped accepting.
    vi.useFakeTimers();
    const view = watch(snapshot(), NOW + 5 * 60_000);
    view.socket?.fire('connect');

    vi.advanceTimersByTime(3 * 60_000);
    expect(view.socket?.closed).toBe(false);

    // Four minutes: the token's five, less the minute of skew the session layer
    // refreshes ahead by.
    vi.advanceTimersByTime(60_000);
    expect(view.socket?.closed).toBe(true);
  });
});
