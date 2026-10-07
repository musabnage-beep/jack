/**
 * WebSocket event contract.
 *
 * Rooms:
 *   `user:{userId}`     - a customer's own devices
 *   `branch:{branchId}` - every employee signed in to that branch
 *   `admin`             - platform administrators
 *   `order:{orderId}`   - whoever is watching one delivery move
 *
 * The first three are joined from the token the moment a socket connects: they
 * are who you are, and nothing is asked. `order:{orderId}` is different - it is
 * joined on request, and the request is authorised against the order every time,
 * because it is the room a driver's live position is published to.
 *
 * It exists as its own room rather than folding location into the branch and
 * user rooms because of volume. A fix every fifteen seconds for every delivery in
 * progress, pushed at every employee signed in to the branch whether or not they
 * have a map open, is a great deal of traffic to send to nobody. Watching is
 * therefore explicit, and stops when the screen closes.
 *
 * Events are one-way server -> client notifications. A client never changes
 * business state over the socket; it calls the REST endpoint and receives the
 * echo here. The two client messages below are the sole exception and change
 * nothing - they ask to start and stop receiving something the caller is already
 * entitled to read.
 */

import { type OrderStatus, type PaymentStatus } from './enums.js';
import { type DriverLocationDto } from './schemas/tracking.js';

export const WS_EVENTS = {
  ORDER_CREATED: 'order.created',
  ORDER_STATUS_CHANGED: 'order.status_changed',
  ORDER_PAYMENT_UPDATED: 'order.payment_updated',
  ORDER_CANCELLED: 'order.cancelled',
  INVENTORY_LOW_STOCK: 'inventory.low_stock',
  INVENTORY_UPDATED: 'inventory.updated',
  DRIVER_LOCATION_UPDATED: 'driver.location.updated',
  DELIVERY_TRACKING_STARTED: 'delivery.tracking.started',
  DELIVERY_TRACKING_STOPPED: 'delivery.tracking.stopped',
} as const;

/**
 * The only two things a client may send.
 *
 * Both are scoped to a single order and both are checked against the caller's
 * identity on arrival - a customer may watch their own order, branch staff may
 * watch one of their branch's, an administrator any. A socket that asks for an
 * order it cannot read is refused and stays in the rooms it already holds; it is
 * not disconnected, because the usual cause is a screen the user left open while
 * the order was reassigned, not an attack.
 */
export const WS_CLIENT_EVENTS = {
  WATCH_ORDER: 'order.watch',
  UNWATCH_ORDER: 'order.unwatch',
} as const;

export type WsClientEventName = (typeof WS_CLIENT_EVENTS)[keyof typeof WS_CLIENT_EVENTS];

export type WatchOrderMessage = { orderId: string };

/** The server's answer to a watch request. `ok: false` is a refusal, not a drop. */
export type WatchOrderAck = { ok: true; orderId: string } | { ok: false; reason: string };

export type WsEventName = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

export type OrderCreatedEvent = {
  orderId: string;
  orderNumber: string;
  branchId: string;
  customerId: string;
  total: number;
  itemCount: number;
  placedAt: string;
};

export type OrderStatusChangedEvent = {
  orderId: string;
  orderNumber: string;
  branchId: string;
  customerId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  changedAt: string;
  /** Present from `courier_assigned` onward, for the employee queue only. */
  courierName?: string;
};

export type OrderPaymentUpdatedEvent = {
  orderId: string;
  orderNumber: string;
  branchId: string;
  customerId: string;
  paymentStatus: PaymentStatus;
  changedAt: string;
};

export type InventoryLowStockEvent = {
  branchId: string;
  productId: string;
  productNameAr: string;
  stockQuantity: number;
  lowStockThreshold: number;
};

export type InventoryUpdatedEvent = {
  branchId: string;
  productId: string;
  stockQuantity: number;
  isAvailable: boolean;
};

/**
 * A driver has moved.
 *
 * Published to `order:{orderId}` only, which is what keeps one customer from
 * receiving another's driver. The payload carries no courier id, no phone
 * number and no vehicle detail: a map needs a point and a time, and everything
 * else would be handing out an employee's whereabouts to anyone who asked.
 *
 * `location.recordedAt` is when the GPS chip took the reading. It is not the
 * time this event was emitted, and clients must not substitute one for the
 * other - the gap between them is precisely the staleness the customer is owed.
 */
export type DriverLocationUpdatedEvent = {
  orderId: string;
  location: DriverLocationDto;
};

/**
 * The tracking window has opened. Sent when an order reaches `out_for_delivery`.
 *
 * Carries no position. The driver's first fix arrives as its own event moments
 * later, and sending a stale one here would open the map on a marker parked at
 * the branch.
 */
export type DeliveryTrackingStartedEvent = {
  orderId: string;
  driverName: string;
  startedAt: string;
};

/**
 * The tracking window has closed, and why.
 *
 * Every client that receives this hides the map immediately. It is the one
 * message that must never be inferred from silence or from a timeout, because
 * the difference between "the delivery finished" and "the phone went quiet"
 * decides whether a customer keeps waiting at the door.
 *
 * There is no `reassigned` reason, and its absence is a fact about the state
 * machine rather than an omission. `reassign_courier` is reachable only from
 * `courier_assigned`, `driver_accepted` and `driver_at_store` - every one of
 * them before the goods leave the branch, and so before tracking has started.
 * A driver can never be swapped out from under a customer who is watching a map,
 * because by then there is a bag on a bike and swapping it would take a drive
 * back. What can happen is fail-then-retry, and that is an honest `failed`
 * followed later by a fresh `delivery.tracking.started` under the new driver.
 */
export type DeliveryTrackingStoppedEvent = {
  orderId: string;
  reason: 'delivered' | 'failed' | 'cancelled';
  stoppedAt: string;
};

export type WsEventPayloadMap = {
  [WS_EVENTS.ORDER_CREATED]: OrderCreatedEvent;
  [WS_EVENTS.ORDER_STATUS_CHANGED]: OrderStatusChangedEvent;
  [WS_EVENTS.ORDER_PAYMENT_UPDATED]: OrderPaymentUpdatedEvent;
  [WS_EVENTS.ORDER_CANCELLED]: OrderStatusChangedEvent;
  [WS_EVENTS.INVENTORY_LOW_STOCK]: InventoryLowStockEvent;
  [WS_EVENTS.INVENTORY_UPDATED]: InventoryUpdatedEvent;
  [WS_EVENTS.DRIVER_LOCATION_UPDATED]: DriverLocationUpdatedEvent;
  [WS_EVENTS.DELIVERY_TRACKING_STARTED]: DeliveryTrackingStartedEvent;
  [WS_EVENTS.DELIVERY_TRACKING_STOPPED]: DeliveryTrackingStoppedEvent;
};

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function branchRoom(branchId: string): string {
  return `branch:${branchId}`;
}

/**
 * The room one delivery's position is published to.
 *
 * Membership is granted per socket after an authorisation check and is revoked
 * when tracking stops, so the room's name being guessable costs nothing: knowing
 * it does not get you into it.
 */
export function orderRoom(orderId: string): string {
  return `order:${orderId}`;
}

export const ADMIN_ROOM = 'admin';
