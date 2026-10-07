import 'server-only';

import { io } from 'socket.io-client';
import { WS_CLIENT_EVENTS, WS_EVENTS, isNewerFix } from '@jack/contracts';
import type { Socket } from 'socket.io-client';
import type {
  DeliveryTrackingStartedEvent,
  DeliveryTrackingStoppedEvent,
  DriverLocationUpdatedEvent,
  OrderTrackingDto,
  WatchOrderAck,
  WatchOrderMessage,
} from '@jack/contracts';

import { REFRESH_SKEW_MS } from './session-cookie';
import { apiUrl } from './env';
import type { TrackingFrame } from './tracking-frame';

/**
 * A driver's position, from the API's socket to a dashboard's browser.
 *
 * The last hop is Server-Sent Events rather than a second WebSocket, and that is
 * the whole point of this file. `env.ts` states the rule the dashboards are
 * built on: *the browser never learns the API's address, because the browser
 * never talks to it*. A socket.io connection opened from the page would need
 * both that address and a bearer token in client JavaScript, which would undo
 * the httpOnly cookie the entire session layer exists to keep.
 *
 * So the Next server is the socket client, exactly as it is already the HTTP
 * client. It holds the connection, authenticates it with the access token out of
 * the session cookie, folds the three tracking events into one `OrderTrackingDto`
 * and pushes that down a same-origin event stream. The browser sends a cookie it
 * cannot read to a path on its own origin, and that is all it ever knows.
 *
 * The stream is deliberately mortal. It is capped at the life of the token that
 * opened it, and when that runs out the stream ends - whereupon `EventSource`
 * reconnects on its own, passes through the session middleware, which refreshes
 * the cookie, and a new socket opens with a token that is good again. Reconnection
 * is therefore not implemented here at all; it falls out of two mechanisms that
 * already exist.
 */

/**
 * A comment frame, often enough that nothing between here and the browser
 * mistakes a quiet delivery for a dead connection. Proxies commonly reap an idle
 * response at a minute, and a driver waiting at a level crossing is quiet for
 * longer than that.
 */
const HEARTBEAT_MS = 20_000;

/**
 * The longest a stream may live even if the token would allow more.
 *
 * A cap rather than an optimisation: it bounds how long one open tab can pin a
 * socket on the API, and it means a stream that somehow stops receiving is
 * replaced rather than held forever by a page nobody is looking at.
 */
const MAX_STREAM_MS = 10 * 60_000;

/** Only the three events a tracking view has any use for. */
type TrackingEvents = {
  [WS_EVENTS.DRIVER_LOCATION_UPDATED]: (payload: DriverLocationUpdatedEvent) => void;
  [WS_EVENTS.DELIVERY_TRACKING_STARTED]: (payload: DeliveryTrackingStartedEvent) => void;
  [WS_EVENTS.DELIVERY_TRACKING_STOPPED]: (payload: DeliveryTrackingStoppedEvent) => void;
};

/** And the two messages a client is allowed to send. */
type TrackingRequests = {
  [WS_CLIENT_EVENTS.WATCH_ORDER]: (
    body: WatchOrderMessage,
    ack: (answer: WatchOrderAck) => void,
  ) => void;
  [WS_CLIENT_EVENTS.UNWATCH_ORDER]: (body: WatchOrderMessage) => void;
};

const encoder = new TextEncoder();

export type TrackingStreamOptions = {
  accessToken: string;
  /** Epoch milliseconds at which that token stops being accepted. */
  expiresAt: number;
  orderId: string;
  /** The REST read the route handler already did, sent as the first frame. */
  snapshot: OrderTrackingDto;
  /** The request's signal, so closing the tab closes the socket. */
  signal: AbortSignal;
  now?: number;
};

export function trackingStream(options: TrackingStreamOptions): ReadableStream<Uint8Array> {
  const { accessToken, expiresAt, orderId, snapshot, signal, now = Date.now() } = options;

  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let socket: Socket<TrackingEvents, TrackingRequests> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  let current: OrderTrackingDto = snapshot;

  function write(text: string): void {
    if (controller === null) return;
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      // The browser went away between the check and the write.
      stop();
    }
  }

  function send(frame: TrackingFrame): void {
    write(`data: ${JSON.stringify(frame)}\n\n`);
  }

  function publish(next: OrderTrackingDto): void {
    current = next;
    send({ kind: 'tracking', tracking: next });
  }

  function stop(): void {
    if (controller === null) return;
    const ending = controller;
    controller = null;

    if (heartbeat !== null) clearInterval(heartbeat);
    if (deadline !== null) clearTimeout(deadline);
    heartbeat = null;
    deadline = null;

    // Leaves the room on the way out rather than letting the server reap it, so
    // a dispatcher who closes a tab stops costing the API a subscription
    // immediately.
    socket?.emit(WS_CLIENT_EVENTS.UNWATCH_ORDER, { orderId });
    socket?.close();
    socket = null;

    try {
      ending.close();
    } catch {
      // Already closed from the other end. Nothing left to do.
    }
  }

  /**
   * A fix has arrived.
   *
   * The same guard the API and the customer app apply, for the same reason: a
   * phone flushing a queue it built in a tunnel hands over real, correctly
   * timestamped readings *behind* newer ones, and arrival order is not
   * chronological order. Letting one through would walk the marker back down
   * the street.
   *
   * A fix arriving is also taken as proof the window is open. The API does not
   * publish into an order's room once tracking has stopped, so this is what lets
   * the panel open on the first event instead of on the next page load.
   */
  function onLocation(payload: DriverLocationUpdatedEvent): void {
    if (payload.orderId !== orderId) return;

    const held = current.location;
    const newer = isNewerFix({
      incomingAt: new Date(payload.location.recordedAt),
      storedAt: held === null ? null : new Date(held.recordedAt),
    });
    if (!newer) return;

    publish({ ...current, isTracking: true, location: payload.location });
  }

  /**
   * The window has opened, and no position comes with it.
   *
   * None is invented either: the driver's first fix is its own event moments
   * later, and carrying the last delivery's position into this one would park a
   * marker at whichever door the previous order ended at.
   */
  function onStarted(payload: DeliveryTrackingStartedEvent): void {
    if (payload.orderId !== orderId) return;
    publish({
      ...current,
      isTracking: true,
      driverName: payload.driverName,
      location: null,
    });
  }

  /**
   * The window has shut, and the position goes with the flag.
   *
   * The stream ends here rather than idling: there is nothing further to send,
   * and the panel closes its own `EventSource` on this frame so the end of the
   * response is not read as a connection to retry.
   */
  function onStopped(payload: DeliveryTrackingStoppedEvent): void {
    if (payload.orderId !== orderId) return;
    publish({ ...current, isTracking: false, location: null });
    stop();
  }

  function connect(): void {
    const opened = io(realtimeUrl(), {
      // Straight to websockets: the polling handshake would be an extra round
      // trip on a connection that is about to be upgraded anyway.
      transports: ['websocket'],
      auth: { token: accessToken },
      // socket.io's own reconnection is left on here, unlike in the phone apps.
      // It replays the handshake - and so this token - unchanged, which is a bug
      // on a client that outlives its credential and harmless on one that
      // deliberately does not.
      reconnectionDelayMax: 10_000,
    }) as Socket<TrackingEvents, TrackingRequests>;

    opened.on('connect', () => {
      send({ kind: 'link', connected: true });
      opened.emit(WS_CLIENT_EVENTS.WATCH_ORDER, { orderId }, (answer: WatchOrderAck) => {
        // A refusal is an ordinary answer - most often a dashboard left open
        // while an order moved out of this branch - and the honest response is
        // to end the stream rather than hold a socket that will carry nothing.
        if (!answer.ok) stop();
      });
    });

    opened.on('disconnect', () => {
      send({ kind: 'link', connected: false });
    });
    opened.on('connect_error', () => {
      send({ kind: 'link', connected: false });
    });

    opened.on(WS_EVENTS.DRIVER_LOCATION_UPDATED, onLocation);
    opened.on(WS_EVENTS.DELIVERY_TRACKING_STARTED, onStarted);
    opened.on(WS_EVENTS.DELIVERY_TRACKING_STOPPED, onStopped);

    socket = opened;
  }

  return new ReadableStream<Uint8Array>({
    start(started): void {
      controller = started;
      signal.addEventListener('abort', stop, { once: true });

      // Before the socket is even open. The panel has something to draw on the
      // first byte, and an order whose window is already shut never costs a
      // connection at all.
      publish(current);
      if (!current.isTracking) {
        stop();
        return;
      }

      connect();

      heartbeat = setInterval(() => {
        // An SSE comment: ignored by `EventSource`, but it is bytes on the wire,
        // which is what keeps an idle stream from being reaped.
        write(': keep-alive\n\n');
      }, HEARTBEAT_MS);

      // Whichever runs out first, the token or the cap. `EventSource` reconnects
      // by itself afterwards, through the middleware that refreshes the cookie.
      const remaining = Math.max(0, expiresAt - now - REFRESH_SKEW_MS);
      deadline = setTimeout(stop, Math.min(remaining, MAX_STREAM_MS));
    },
    cancel(): void {
      stop();
    },
  });
}

/**
 * The gateway's namespace, derived from the REST base.
 *
 * Derived rather than configured separately so a deployment pointed at staging
 * cannot end up with its map wired to production. The `/api/v1` suffix goes
 * because the socket namespace is not versioned the way the REST surface is.
 */
function realtimeUrl(): string {
  const api = new URL(apiUrl());
  return new URL('/realtime', api.origin).toString();
}
