import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ADMIN_ROOM, WS_CLIENT_EVENTS, branchRoom, orderRoom, userRoom } from '@jack/contracts';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { WatchOrderAck } from '@jack/contracts';

import { OrderAudienceService } from './order-audience.service';
import { PrincipalService } from '../auth/principal.service';
import { RealtimeService } from './realtime.service';
import type { RequestUser } from '../auth/auth.types';

/**
 * How often every open socket's session is checked again.
 *
 * An HTTP request re-reads the principal on every call, so a suspension takes
 * effect within one request. A socket has no such rhythm: it is opened once and
 * may then sit there all day receiving a driver's position. Without this sweep,
 * revoking a session would close the front door and leave the window open.
 *
 * A minute is measured against what is actually at stake - a marker on a map,
 * refreshed every fifteen seconds. Anything tighter buys a few seconds for a
 * database read per socket per tick, and the moment that really matters, the end
 * of a delivery, is handled properly by emptying the room rather than by waiting
 * for a sweep to notice.
 */
const SESSION_SWEEP_INTERVAL_MS = 60_000;

/**
 * What the gateway remembers about a socket once it is authenticated.
 *
 * The principal and nothing else. The token that opened the connection is not
 * kept: it expires in a quarter of an hour, which is shorter than a delivery,
 * and the sweep re-checks `user.sessionId` instead - the session being the thing
 * that actually gets revoked.
 */
type SocketPrincipal = { user: RequestUser };

/**
 * The one authenticated socket door.
 *
 * A handshake is not an HTTP request and cannot run a Nest guard, so identity is
 * resolved here by hand - but through `PrincipalService`, the same object
 * `JwtAuthGuard` uses. Two implementations of "who is this" is exactly how a
 * socket ends up outliving the authority that opened it, so there is only one.
 *
 * A socket that fails to authenticate is disconnected immediately and joins
 * nothing. Everything past this point may assume `socket.data.user` is a
 * principal the database confirmed.
 *
 * Rooms are joined in two different ways, and the difference is the whole design:
 *
 *   - `user:`, `branch:` and `admin` are *who you are*. They are joined at
 *     connection time straight from the resolved principal. Nothing is asked,
 *     because a client cannot request them and cannot influence them.
 *   - `order:` is *what you are looking at*. It is asked for, it is checked
 *     against the order every single time, and it is left when the screen closes
 *     or when tracking ends. A refusal is an ack with `ok: false`, never a drop.
 *
 * CORS is not configured here. It is set once on the adapter in `main.ts` from
 * the same allowlist the REST API uses, so there is no second place for an
 * origin to be let in.
 */
@WebSocketGateway({ namespace: '/realtime' })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);
  private sweep: NodeJS.Timeout | null = null;

  constructor(
    private readonly principals: PrincipalService,
    private readonly audience: OrderAudienceService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(namespace: Namespace): void {
    this.realtime.attach(namespace);

    this.sweep = setInterval(() => {
      void this.revalidate(namespace);
    }, SESSION_SWEEP_INTERVAL_MS);
    // A background timer is not a reason to keep the process alive.
    this.sweep.unref();

    this.logger.log('Realtime gateway listening on /realtime');
  }

  onModuleDestroy(): void {
    if (this.sweep !== null) clearInterval(this.sweep);
    this.sweep = null;
  }

  /**
   * Authenticates the handshake and joins the rooms the principal is owed.
   *
   * The token is read from `handshake.auth.token` first, which is where the web
   * and Dart clients both put it, and from an `Authorization` header second for
   * anything that cannot set handshake auth. Never from the query string: query
   * strings are written to proxy logs, and an access token in a log is a session
   * somebody can pick up later.
   */
  async handleConnection(socket: Socket): Promise<void> {
    const token = handshakeToken(socket);
    if (token === null) return disconnect(socket);

    let user: RequestUser;
    try {
      user = await this.principals.resolve(token);
    } catch {
      // The reason is not reported back. A client that cannot authenticate has
      // no need to learn whether its token was malformed, expired, or belonged
      // to a suspended account, and saying which would answer questions for
      // somebody probing with tokens they found.
      return disconnect(socket);
    }

    socket.data = { user } satisfies SocketPrincipal;
    await this.join(socket, user);
  }

  /**
   * Asks to watch one delivery.
   *
   * The check runs on every request rather than being cached on the socket,
   * because the answer changes underneath a connection that is already open: an
   * order is reassigned, a driver's shift ends, an employee moves branch. That a
   * socket was allowed in this morning is not evidence of anything now.
   */
  @SubscribeMessage(WS_CLIENT_EVENTS.WATCH_ORDER)
  async watchOrder(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<WatchOrderAck> {
    const user = principalOf(socket);
    if (user === null) {
      disconnect(socket);
      return { ok: false, reason: 'unauthenticated' };
    }

    const orderId = orderIdOf(body);
    if (orderId === null) return { ok: false, reason: 'invalid_order_id' };

    const allowed = await this.audience.mayWatch(user, orderId);
    // One answer for "not yours" and for "no such order", for the reason the
    // REST read gives one: telling them apart lets somebody count the shop's
    // trade by walking the id space.
    if (!allowed) return { ok: false, reason: 'not_found' };

    await socket.join(orderRoom(orderId));
    return { ok: true, orderId };
  }

  /**
   * Stops watching.
   *
   * Not authorised, and it does not need to be: you may always stop receiving
   * something. A socket that leaves a room it was never in is a no-op.
   */
  @SubscribeMessage(WS_CLIENT_EVENTS.UNWATCH_ORDER)
  async unwatchOrder(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<WatchOrderAck> {
    const orderId = orderIdOf(body);
    if (orderId === null) return { ok: false, reason: 'invalid_order_id' };

    await socket.leave(orderRoom(orderId));
    return { ok: true, orderId };
  }

  private async join(socket: Socket, user: RequestUser): Promise<void> {
    // Everyone gets their own room, drivers and staff included: it is how a push
    // reaches one person's devices without naming a screen.
    const rooms = [userRoom(user.id)];

    if (user.role === 'admin') rooms.push(ADMIN_ROOM);
    // Employees and branch managers only. A driver's branch lives on
    // `user.driver.branchId` and deliberately not on `user.branchId`, so this
    // cannot accidentally hand a driver an employee's view of the branch.
    if (user.branchId !== null) rooms.push(branchRoom(user.branchId));

    await socket.join(rooms);
  }

  /**
   * Re-resolves every socket this instance holds and drops the ones that no
   * longer stand up: a revoked session, a suspended account, a driver profile
   * that has been retired.
   *
   * Only local sockets, deliberately. Under the Redis adapter each instance owns
   * its own connections, so each sweeping its own covers the fleet exactly once
   * and no instance reaches across to mutate state it does not hold.
   *
   * Rooms are refreshed as a side effect of re-joining, which matters for the
   * one case that would otherwise go stale: an employee moved to another branch
   * while their dashboard stayed open.
   */
  private async revalidate(namespace: Namespace): Promise<void> {
    for (const socket of namespace.sockets.values()) {
      const current = principalOf(socket);
      if (current === null) {
        disconnect(socket);
        continue;
      }

      let user: RequestUser;
      try {
        user = await this.principals.resolveSession(current.sessionId);
      } catch {
        disconnect(socket);
        continue;
      }

      socket.data = { user } satisfies SocketPrincipal;

      if (user.branchId !== current.branchId || user.role !== current.role) {
        if (current.branchId !== null) await socket.leave(branchRoom(current.branchId));
        if (current.role === 'admin') await socket.leave(ADMIN_ROOM);
        await this.join(socket, user);
      }
    }
  }
}

function principalOf(socket: Socket): RequestUser | null {
  const data: unknown = socket.data;
  if (typeof data !== 'object' || data === null || !('user' in data)) return null;

  const { user } = data;
  return typeof user === 'object' && user !== null ? (user as RequestUser) : null;
}

/**
 * The order id out of a client message, or null.
 *
 * Strict about the shape and silent about why. A socket message is unvalidated
 * input from exactly the same place a request body comes from, and the answer to
 * a malformed one is a refusal rather than an explanation.
 */
function orderIdOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('orderId' in body)) return null;

  const { orderId } = body;
  if (typeof orderId !== 'string') return null;

  return UUID.test(orderId) ? orderId : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function handshakeToken(socket: Socket): string | null {
  const auth: unknown = socket.handshake.auth;
  if (typeof auth === 'object' && auth !== null && 'token' in auth) {
    const { token } = auth;
    if (typeof token === 'string' && token.length > 0) return token;
  }

  const header = socket.handshake.headers.authorization;
  if (typeof header !== 'string') return null;

  const [scheme, value] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !value) return null;

  return value;
}

function disconnect(socket: Socket): void {
  // `true` closes the underlying transport rather than leaving it open for a
  // reconnect that would fail in exactly the same way.
  socket.disconnect(true);
}
