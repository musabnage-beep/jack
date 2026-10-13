import { DRIVER_HELD_STATUSES } from '@jack/contracts';
import type {
  CartLine,
  OrderDeliveryDto,
  OrderDto,
  OrderItemDto,
  OrderStatusEventDto,
  OrderTotalsDto,
} from '@jack/contracts';
import type {
  Address,
  Courier,
  Delivery,
  Order,
  OrderItem,
  OrderStatusEvent,
} from '@prisma/client';

/**
 * The delivery leg is optional in the row and that is load-bearing, not lazy
 * typing. Staff and driver queries include it; a customer's do not, so the
 * courier's name and phone number never reach a customer's device. A customer
 * asking where their order is gets a status, which is the question they asked.
 */
export type OrderRow = Order & {
  items: OrderItem[];
  delivery?: (Delivery & { courier: Courier | null }) | null;
};

export function toOrderItemDto(row: OrderItem): OrderItemDto {
  return {
    id: row.id,
    productId: row.productId,
    productNameAr: row.productNameAr,
    productNameEn: row.productNameEn,
    productImageUrl: row.productImageUrl,
    sku: row.sku,
    unitPrice: row.unitPrice,
    quantity: row.quantity,
    lineTotal: row.lineTotal,
  };
}

export function toOrderTotals(row: Order): OrderTotalsDto {
  return {
    subtotal: row.subtotal,
    discount: row.discountAmount,
    deliveryFee: row.deliveryFee,
    taxableAmount: row.taxableAmount,
    vatAmount: row.vatAmount,
    total: row.total,
    vatBasisPoints: row.vatBasisPoints,
    pricesIncludeVat: row.pricesIncludeVat,
  };
}

export function toOrderDto(row: OrderRow): OrderDto {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    fulfillmentType: row.fulfillmentType,
    branchId: row.branchId,
    customerId: row.customerId,
    items: row.items.map(toOrderItemDto),
    totals: toOrderTotals(row),
    couponCode: row.couponCode,
    notes: row.notes,
    deliveryAddress: toDeliveryAddress(row),
    delivery: toDeliveryDto(row.delivery ?? null),
    placedAt: row.placedAt.toISOString(),
    estimatedReadyAt: row.estimatedReadyAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancellationReason: row.cancellationReason,
    // Null here, and null is the only value this mapper can produce. Every
    // staff and driver response goes through it, so none of them can carry the
    // code even if somebody later includes the delivery relation in a query
    // that did not have it. `toCustomerOrderDto` is the one exception, and it
    // has to be asked for by name.
    deliveryCode: null,
  };
}

/**
 * The same order, as the customer who placed it is allowed to read it - which is
 * to say, with the delivery code on it.
 *
 * The code arrives as an argument rather than being read off the row, because
 * the decision about whether there is a code to show is not a mapping decision:
 * it depends on the clock and on the driver being at the door. See
 * `DeliveryVerificationService.codeForCustomer`, which is the only caller that
 * should ever be computing this value.
 */
export function toCustomerOrderDto(row: OrderRow, deliveryCode: string | null): OrderDto {
  return { ...toOrderDto(row), deliveryCode };
}

/**
 * The same order, as the driver carrying it is allowed to read it.
 *
 * The one difference is the customer's phone number, and it is withheld the
 * moment the order stops being live work. A driver on the doorstep must be able
 * to ring the customer; a driver scrolling last month's deliveries has no errand
 * that needs the number, and leaving it there turns a history tab into a
 * downloadable contact list for every household the branch serves.
 *
 * Withheld as an empty string rather than a null because that is already what
 * this DTO means by "no number": `toDeliveryAddress` maps an absent column the
 * same way, and both apps read emptiness as "nobody to call". A second spelling
 * of absent would only give a client something new to get wrong.
 *
 * Everything else survives. A driver's completed deliveries are their record of
 * the work, and a trip they can no longer identify is not much of one.
 */
export function toDriverOrderDto(row: OrderRow): OrderDto {
  const dto = toOrderDto(row);
  if (dto.deliveryAddress === null || DRIVER_HELD_STATUSES.includes(row.status)) return dto;

  return {
    ...dto,
    deliveryAddress: { ...dto.deliveryAddress, recipientPhone: '' },
  };
}

/**
 * Reads the address back out of the order's own snapshot columns, never from the
 * live Address row. A customer who corrects a typo in their saved address must
 * not retroactively change where a past order was delivered.
 */
function toDeliveryAddress(row: Order): OrderDto['deliveryAddress'] {
  // Pickup orders have no address at all, and a delivery order is written with
  // every snapshot column populated, so one missing field means "not delivery".
  if (
    row.shipRecipientName === null ||
    row.shipCity === null ||
    row.shipStreet === null ||
    row.shipLatitude === null ||
    row.shipLongitude === null
  ) {
    return null;
  }

  return {
    recipientName: row.shipRecipientName,
    recipientPhone: row.shipRecipientPhone ?? '',
    city: row.shipCity,
    district: row.shipDistrict ?? '',
    street: row.shipStreet,
    buildingNo: row.shipBuildingNo,
    apartmentNo: row.shipApartmentNo,
    notes: row.shipNotes,
    latitude: row.shipLatitude,
    longitude: row.shipLongitude,
  };
}

/**
 * The delivery leg, for the dashboard that has to answer "who has it".
 *
 * The courier's details are read through the relation rather than copied onto
 * the delivery row, so a driver who changes their phone number is reachable on
 * the new one for the order they are carrying right now. The timestamps are the
 * opposite - they are the record of what happened and never change.
 *
 * `availability` is null for an external courier, matching `toCourierDto`: a
 * rider with no app has no shift to be on, which is a different thing from
 * being off one.
 */
function toDeliveryDto(
  row: (Delivery & { courier: Courier | null }) | null,
): OrderDeliveryDto | null {
  if (row === null) return null;

  const courier = row.courier;
  const hasLogin = courier !== null && courier.userId !== null;

  return {
    courierId: row.courierId,
    courierName: courier?.name ?? null,
    courierPhone: courier?.phone ?? null,
    courierAvailability: hasLogin ? courier.availability : null,
    requestedAt: row.requestedAt.toISOString(),
    assignedAt: row.assignedAt?.toISOString() ?? null,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    atStoreAt: row.atStoreAt?.toISOString() ?? null,
    pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    arrivedAt: row.arrivedAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    failedAt: row.failedAt?.toISOString() ?? null,
    failureReason: row.failureReason,
    declineCount: row.declineCount,
    proof: row.deliveredAt === null ? null : toProofDto(row),
    codCollectedAmount: row.codCollectedAmount,
  };
}

/**
 * The proof, keyed off `deliveredAt` rather than off whether any of its own
 * fields are set.
 *
 * A delivery with no position and no note and no code is still a delivery that
 * happened, and a dashboard needs to be able to say so - with the fields it does
 * not have showing as missing. Deriving the presence of the object from the
 * presence of its contents would make exactly that case indistinguishable from
 * an order still on the road.
 *
 * The code itself is never in here. There is nothing to prove with it after the
 * fact, and a column holding yesterday's doorstep secrets is a column somebody
 * eventually puts on a screen.
 */
function toProofDto(row: Delivery): NonNullable<OrderDeliveryDto['proof']> {
  return {
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    latitude: row.proofLatitude,
    longitude: row.proofLongitude,
    imageUrl: row.proofImageUrl,
    recipientNote: row.recipientNote,
  };
}

export function toOrderStatusEventDto(row: OrderStatusEvent): OrderStatusEventDto {
  return {
    id: row.id,
    orderId: row.orderId,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    actorId: row.actorId,
    actorRole: row.actorRole,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Freezes a saved address into the columns the order keeps for itself.
 * Taken at checkout and never recomputed.
 */
export type AddressSnapshot = {
  shipRecipientName: string;
  shipRecipientPhone: string;
  shipCity: string;
  shipDistrict: string;
  shipStreet: string;
  shipBuildingNo: string | null;
  shipApartmentNo: string | null;
  shipNotes: string | null;
  shipLatitude: number;
  shipLongitude: number;
};

export function toAddressSnapshot(address: Address): AddressSnapshot {
  return {
    shipRecipientName: address.recipientName,
    shipRecipientPhone: address.recipientPhone,
    shipCity: address.city,
    shipDistrict: address.district,
    shipStreet: address.street,
    shipBuildingNo: address.buildingNo,
    shipApartmentNo: address.apartmentNo,
    shipNotes: address.notes,
    shipLatitude: address.latitude,
    shipLongitude: address.longitude,
  };
}

/**
 * Turns priced cart lines into the order's own item rows.
 *
 * The product name, image and price are copied rather than referenced, because
 * an order is a record of what was bought at a moment, not a live view of the
 * catalogue. Renaming or repricing a product must not rewrite history.
 */
export function toOrderItemData(lines: readonly CartLine[]): Array<{
  productId: string;
  productNameAr: string;
  productNameEn: string | null;
  productImageUrl: string | null;
  sku: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}> {
  return lines.map((line) => ({
    productId: line.productId,
    productNameAr: line.name.ar,
    productNameEn: line.name.en ?? null,
    productImageUrl: line.imageUrl,
    sku: line.sku,
    unitPrice: line.unitPrice,
    quantity: line.quantity,
    lineTotal: line.lineTotal,
  }));
}
