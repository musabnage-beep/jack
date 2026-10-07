import { Injectable, Logger } from '@nestjs/common';
import { ADMIN_ROOM, branchRoom, orderRoom, userRoom } from '@jack/contracts';
import type { Namespace } from 'socket.io';
import type { WsEventName, WsEventPayloadMap } from '@jack/contracts';

/**
 * How the rest of the API pushes something to a connected client.
 *
 * A separate object from the gateway so that no feature module has to import
 * socket.io to say "a driver moved". `OrdersService` and `TrackingService`
 * depend on this narrow interface; the gateway hands it a server when one comes
 * up, and everything keeps working when one does not.
 *
 * That last part is the important design decision here. Every method is
 * best-effort and none of them throws. A realtime push is a nicety on top of
 * state that is already committed and already readable over REST - a customer
 * whose socket dropped still sees the driver when they pull to refresh. Letting
 * a failed emit propagate would mean a disconnected dashboard could roll back a
 * delivery, which is a far worse outcome than a map that updates late.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Namespace | null = null;

  /**
   * Called once by the gateway when socket.io has initialised.
   *
   * A `Namespace` and not a `Server`, because everything this app does over a
   * socket happens inside `/realtime`. Holding the narrower handle means an
   * emit from here cannot escape into the default namespace by accident.
   */
  attach(server: Namespace): void {
    this.server = server;
  }

  get isConnected(): boolean {
    return this.server !== null;
  }

  toUser<E extends WsEventName>(userId: string, event: E, payload: WsEventPayloadMap[E]): void {
    this.emit(userRoom(userId), event, payload);
  }

  toBranch<E extends WsEventName>(branchId: string, event: E, payload: WsEventPayloadMap[E]): void {
    this.emit(branchRoom(branchId), event, payload);
  }

  toAdmins<E extends WsEventName>(event: E, payload: WsEventPayloadMap[E]): void {
    this.emit(ADMIN_ROOM, event, payload);
  }

  /**
   * Publishes to everyone currently watching one delivery.
   *
   * The room is the whole authorisation story for live location: membership was
   * granted per socket after a check, so this method does not re-ask who is
   * listening. Nothing may be emitted here that the *least* privileged possible
   * member - the customer who placed the order - is not entitled to see.
   */
  toOrderWatchers<E extends WsEventName>(
    orderId: string,
    event: E,
    payload: WsEventPayloadMap[E],
  ): void {
    this.emit(orderRoom(orderId), event, payload);
  }

  /**
   * Empties an order's room.
   *
   * Called the instant tracking stops. Clients are told first and are expected
   * to hide the map themselves, but a client is the one participant that cannot
   * be relied on: an old build, a paused tab, a screen someone left open. Making
   * them leave the room means a socket that ignored the message still receives
   * nothing further, so the guarantee "no live location after delivery" does not
   * depend on every client honouring it.
   */
  closeOrderRoom(orderId: string): void {
    const server = this.server;
    if (server === null) return;

    try {
      const room = orderRoom(orderId);
      // Fire and forget, and not merely out of convenience: under the Redis
      // adapter this is a message to the other instances and there is no
      // acknowledgement to wait for. The guarantee holds either way, because the
      // clients were told to stop first and this only catches the ones that
      // did not listen.
      server.in(room).socketsLeave(room);
    } catch (error) {
      this.logger.warn(`Could not close the room for order ${orderId}: ${describe(error)}`);
    }
  }

  private emit(room: string, event: string, payload: unknown): void {
    const server = this.server;
    if (server === null) return;

    try {
      server.to(room).emit(event, payload);
    } catch (error) {
      this.logger.warn(`Could not emit ${event} to ${room}: ${describe(error)}`);
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
