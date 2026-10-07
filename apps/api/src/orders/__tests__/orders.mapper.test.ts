import { describe, expect, it } from 'vitest';
import type { CartLine } from '@jack/contracts';
import type { Address, Courier, Delivery, OrderItem } from '@prisma/client';

import { toAddressSnapshot, toDriverOrderDto, toOrderDto, toOrderItemData } from '../orders.mapper';
import type { OrderRow } from '../orders.mapper';

const PLACED = new Date('2026-06-15T10:00:00Z');

function order(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: 'order-1',
    orderNumber: 'JM-2026-000123',
    customerId: 'customer-1',
    branchId: 'branch-1',
    status: 'pending',
    paymentStatus: 'pending',
    paymentMethod: 'cod',
    fulfillmentType: 'delivery',
    subtotal: 10_000,
    discountAmount: 1_000,
    taxableAmount: 10_500,
    vatAmount: 1_370,
    deliveryFee: 1_500,
    total: 10_500,
    vatBasisPoints: 1_500,
    pricesIncludeVat: true,
    couponId: null,
    couponCode: null,
    addressId: 'address-1',
    shipRecipientName: 'Sara',
    shipRecipientPhone: '+966555000111',
    shipCity: 'Riyadh',
    shipDistrict: 'Al Olaya',
    shipStreet: 'King Fahd Road',
    shipBuildingNo: '12',
    shipApartmentNo: null,
    shipNotes: null,
    shipLatitude: 24.7136,
    shipLongitude: 46.6753,
    notes: null,
    placedAt: PLACED,
    estimatedReadyAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: PLACED,
    updatedAt: PLACED,
    items: [],
    ...overrides,
  };
}

function item(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'item-1',
    orderId: 'order-1',
    productId: 'product-1',
    productNameAr: 'حليب',
    productNameEn: 'Milk',
    productImageUrl: null,
    sku: 'MILK-1L',
    unitPrice: 500,
    quantity: 2,
    lineTotal: 1_000,
    createdAt: PLACED,
    ...overrides,
  };
}

function courier(overrides: Partial<Courier> = {}): Courier {
  return {
    id: 'courier-1',
    branchId: 'branch-1',
    userId: 'user-1',
    name: 'Faisal',
    phone: '+966555222333',
    provider: 'in_house',
    vehicleType: 'motorcycle',
    plateNumber: 'ABC 1234',
    isActive: true,
    availability: 'busy',
    availabilityChangedAt: PLACED,
    lastActiveAt: PLACED,
    deletedAt: null,
    createdAt: PLACED,
    updatedAt: PLACED,
    ...overrides,
  };
}

function delivery(
  overrides: Partial<Delivery> = {},
  courierOverrides: Partial<Courier> | null = {},
): Delivery & { courier: Courier | null } {
  return {
    id: 'delivery-1',
    orderId: 'order-1',
    courierId: 'courier-1',
    requestedAt: PLACED,
    assignedAt: null,
    acceptedAt: null,
    atStoreAt: null,
    pickedUpAt: null,
    dispatchedAt: null,
    arrivedAt: null,
    deliveredAt: null,
    failedAt: null,
    failureReason: null,
    declineCount: 0,
    lastDeclineReason: null,
    createdAt: PLACED,
    updatedAt: PLACED,
    ...overrides,
    courier: courierOverrides === null ? null : courier(courierOverrides),
  } as Delivery & { courier: Courier | null };
}

describe('toOrderDto', () => {
  it('reports the money exactly as it was recorded', () => {
    const dto = toOrderDto(order());
    expect(dto.totals).toEqual({
      subtotal: 10_000,
      discount: 1_000,
      deliveryFee: 1_500,
      taxableAmount: 10_500,
      vatAmount: 1_370,
      total: 10_500,
      vatBasisPoints: 1_500,
      pricesIncludeVat: true,
    });
  });

  it('carries the tax rate that applied at the time, not today\u2019s', () => {
    // A later VAT change must not appear to have applied retroactively.
    const dto = toOrderDto(order({ vatBasisPoints: 500 }));
    expect(dto.totals.vatBasisPoints).toBe(500);
  });

  it('reads the address from the order\u2019s snapshot, not a live row', () => {
    const dto = toOrderDto(order({ shipStreet: 'Old Street' }));
    expect(dto.deliveryAddress?.street).toBe('Old Street');
  });

  it('has no address for a pickup order', () => {
    const dto = toOrderDto(
      order({
        fulfillmentType: 'pickup',
        addressId: null,
        shipRecipientName: null,
        shipCity: null,
        shipStreet: null,
        shipLatitude: null,
        shipLongitude: null,
      }),
    );
    expect(dto.deliveryAddress).toBeNull();
  });

  it('does not invent coordinates for a half-written snapshot', () => {
    // Without the guard this would report a delivery address at latitude zero,
    // which is a real place in the Gulf of Guinea.
    const dto = toOrderDto(order({ shipLatitude: null, shipLongitude: null }));
    expect(dto.deliveryAddress).toBeNull();
  });

  it('serialises timestamps as ISO strings the clients can parse', () => {
    const dto = toOrderDto(order({ deliveredAt: new Date('2026-06-15T11:30:00Z') }));
    expect(dto.placedAt).toBe('2026-06-15T10:00:00.000Z');
    expect(dto.deliveredAt).toBe('2026-06-15T11:30:00.000Z');
    expect(dto.cancelledAt).toBeNull();
  });

  it('maps the item snapshot rather than the live product', () => {
    const dto = toOrderDto(order({ items: [item()] }));
    expect(dto.items[0]).toMatchObject({
      productNameAr: 'حليب',
      productNameEn: 'Milk',
      unitPrice: 500,
      quantity: 2,
      lineTotal: 1_000,
    });
  });
});

describe('the delivery leg', () => {
  it('is null when the row was read without it', () => {
    // A customer's query omits the join, so their order carries no driver name
    // or phone number. Chasing an order is a conversation with the branch.
    expect(toOrderDto(order()).delivery).toBeNull();
  });

  it('names who has the order, for the dashboard that has to answer it', () => {
    const dto = toOrderDto(
      order({ status: 'out_for_delivery', delivery: delivery({ assignedAt: PLACED }) }),
    );

    expect(dto.delivery).toMatchObject({
      courierId: 'courier-1',
      courierName: 'Faisal',
      courierPhone: '+966555222333',
    });
  });

  it('reads the courier through the relation, so a new number reaches them', () => {
    // The timestamps are the record of what happened and never change; the
    // phone number is how to reach the person carrying the bag right now.
    const dto = toOrderDto(order({ delivery: delivery({}, { phone: '+966500000000' }) }));

    expect(dto.delivery?.courierPhone).toBe('+966500000000');
  });

  it('reports no availability for an external courier with no app', () => {
    // 'offline' would invite a dispatcher to wait for someone never coming on.
    const dto = toOrderDto(order({ delivery: delivery({}, { userId: null }) }));

    expect(dto.delivery?.courierAvailability).toBeNull();
  });

  it('reports the shift of a driver who does have an app', () => {
    const dto = toOrderDto(order({ delivery: delivery({}, { availability: 'busy' }) }));

    expect(dto.delivery?.courierAvailability).toBe('busy');
  });

  it('survives a delivery leg that has not been given to anybody yet', () => {
    const dto = toOrderDto(
      order({ status: 'delivery_requested', delivery: delivery({ courierId: null }, null) }),
    );

    expect(dto.delivery).toMatchObject({
      courierId: null,
      courierName: null,
      courierPhone: null,
      courierAvailability: null,
      assignedAt: null,
    });
  });

  it('serialises every step it has a time for and nulls the rest', () => {
    const accepted = new Date('2026-06-15T10:05:00Z');
    const dto = toOrderDto(
      order({ delivery: delivery({ assignedAt: PLACED, acceptedAt: accepted }) }),
    );

    expect(dto.delivery?.requestedAt).toBe('2026-06-15T10:00:00.000Z');
    expect(dto.delivery?.acceptedAt).toBe('2026-06-15T10:05:00.000Z');
    expect(dto.delivery?.pickedUpAt).toBeNull();
    expect(dto.delivery?.deliveredAt).toBeNull();
  });

  it('carries the decline count, so a refused order is visible as one', () => {
    const dto = toOrderDto(order({ delivery: delivery({ declineCount: 2, failureReason: null }) }));

    expect(dto.delivery?.declineCount).toBe(2);
  });

  it('carries why a delivery failed', () => {
    const dto = toOrderDto(
      order({ delivery: delivery({ failedAt: PLACED, failureReason: 'Nobody at the door' }) }),
    );

    expect(dto.delivery?.failureReason).toBe('Nobody at the door');
  });

  it('records the driver reaching the counter as its own moment', () => {
    // The gap between this and `pickedUpAt` is the branch's own handover time,
    // and nothing earlier in the leg can measure it.
    const atStore = new Date('2026-06-15T10:20:00Z');
    const dto = toOrderDto(order({ delivery: delivery({ atStoreAt: atStore }) }));

    expect(dto.delivery?.atStoreAt).toBe('2026-06-15T10:20:00.000Z');
  });

  it('leaves it null for an external courier who never reported one', () => {
    expect(toOrderDto(order({ delivery: delivery() })).delivery?.atStoreAt).toBeNull();
  });
});

/**
 * The same order, as the driver carrying it is allowed to read it.
 *
 * The brief's rule is "only for authorized active deliveries; do not expose
 * unrelated customer information". Which orders a driver can see at all is the
 * endpoint's business. What this mapper decides is narrower and is the part
 * that outlives the delivery: a finished order is not work, so the number on it
 * is not a number this driver still needs.
 */
describe('toDriverOrderDto', () => {
  const ACTIVE = [
    'courier_assigned',
    'driver_accepted',
    'driver_at_store',
    'picked_up',
    'out_for_delivery',
    'arrived',
  ] as const;

  it.each(ACTIVE)('keeps the customer reachable while the order is live (%s)', (status) => {
    const dto = toDriverOrderDto(order({ status }));
    expect(dto.deliveryAddress?.recipientPhone).toBe('+966555000111');
  });

  it.each(['delivered', 'cancelled', 'delivery_failed', 'ready'] as const)(
    'withholds the number once the order is not this driver\u2019s errand (%s)',
    (status) => {
      // Without this, the history tab is a downloadable contact list for every
      // household the branch serves.
      const dto = toDriverOrderDto(order({ status }));
      expect(dto.deliveryAddress?.recipientPhone).toBe('');
    },
  );

  it('changes nothing else about the order', () => {
    // The driver still needs the street, the name and every figure on it. Only
    // the one field the brief singles out is touched.
    const row = order({ status: 'delivered', items: [item()] });
    const full = toOrderDto(row);
    const redacted = toDriverOrderDto(row);

    expect(redacted).toEqual({
      ...full,
      deliveryAddress: { ...full.deliveryAddress!, recipientPhone: '' },
    });
  });

  it('does not invent an address for a pickup order', () => {
    const dto = toDriverOrderDto(
      order({
        status: 'delivered',
        fulfillmentType: 'pickup',
        addressId: null,
        shipRecipientName: null,
        shipCity: null,
        shipStreet: null,
        shipLatitude: null,
        shipLongitude: null,
      }),
    );

    expect(dto.deliveryAddress).toBeNull();
  });
});

describe('toAddressSnapshot', () => {
  it('freezes every field the order needs to stand alone', () => {
    const address = {
      recipientName: 'Sara',
      recipientPhone: '+966555000111',
      city: 'Riyadh',
      district: 'Al Olaya',
      street: 'King Fahd Road',
      buildingNo: '12',
      apartmentNo: null,
      notes: 'Gate 3',
      latitude: 24.7136,
      longitude: 46.6753,
    } as Address;

    expect(toAddressSnapshot(address)).toEqual({
      shipRecipientName: 'Sara',
      shipRecipientPhone: '+966555000111',
      shipCity: 'Riyadh',
      shipDistrict: 'Al Olaya',
      shipStreet: 'King Fahd Road',
      shipBuildingNo: '12',
      shipApartmentNo: null,
      shipNotes: 'Gate 3',
      shipLatitude: 24.7136,
      shipLongitude: 46.6753,
    });
  });
});

describe('toOrderItemData', () => {
  const line: CartLine = {
    id: 'cart-item-1',
    productId: 'product-1',
    name: { ar: 'حليب', en: 'Milk' },
    sku: 'MILK-1L',
    imageUrl: 'https://cdn.example.com/milk.png',
    unit: 'piece',
    stepQuantity: 1,
    quantity: 3,
    unitPrice: 500,
    lineTotal: 1_500,
    availableQuantity: 10,
    issue: null,
  };

  it('copies the price the cart was priced at', () => {
    expect(toOrderItemData([line])[0]).toMatchObject({
      unitPrice: 500,
      quantity: 3,
      lineTotal: 1_500,
    });
  });

  it('copies the name so a later rename cannot rewrite history', () => {
    expect(toOrderItemData([line])[0]).toMatchObject({
      productNameAr: 'حليب',
      productNameEn: 'Milk',
    });
  });

  it('stores a missing English name as null rather than undefined', () => {
    const arabicOnly: CartLine = { ...line, name: { ar: 'حليب' } };
    expect(toOrderItemData([arabicOnly])[0]?.productNameEn).toBeNull();
  });

  it('maps every line, not just the first', () => {
    expect(toOrderItemData([line, { ...line, productId: 'product-2' }])).toHaveLength(2);
  });
});
