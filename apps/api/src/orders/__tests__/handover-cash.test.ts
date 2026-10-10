import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus, PaymentMethod } from '@jack/contracts';

import { OrdersService } from '../orders.service';
import type { DeliveryVerificationService } from '../delivery-verification.service';
import type { InventoryService } from '../../inventory/inventory.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { OrderRow } from '../orders.mapper';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestUser } from '../../auth/auth.types';
import type { SettingsService } from '../../settings/settings.service';
import type { TrackingService } from '../../tracking/tracking.service';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';
const COURIER = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-03-10T12:00:00.000Z');

const manager = {
  id: 'user-mgr',
  role: 'branch_manager',
  branchId: BRANCH,
  driver: null,
} as RequestUser;

/** 500 flat plus half of the fee. On a 1500 fee that is 1250, and never 1500. */
const compensation = { perDeliveryFee: 500, deliveryFeeShareBasisPoints: 5000 };

function savedOrder(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER_ID,
    orderNumber: 'JM-2026-000123',
    customerId: 'customer-1',
    branchId: BRANCH,
    status: 'delivered',
    paymentStatus: 'pending',
    paymentMethod: 'cod',
    fulfillmentType: 'delivery',
    subtotal: 10_000,
    discountAmount: 0,
    taxableAmount: 10_000,
    vatAmount: 1_500,
    deliveryFee: 1_500,
    total: 13_000,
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
    placedAt: NOW,
    estimatedReadyAt: null,
    deliveredAt: NOW,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    items: [],
    ...overrides,
  };
}

function build(
  locked: { status: OrderStatus; paymentMethod: PaymentMethod; total: number } = {
    status: 'arrived',
    paymentMethod: 'cod',
    total: 13_000,
  },
  leg: { courierId: string | null } | null = { courierId: COURIER },
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([
      {
        status: locked.status,
        payment_method: locked.paymentMethod,
        total: locked.total,
        delivery_fee: 1_500,
        branch_id: BRANCH,
      },
    ]),
    order: { update: vi.fn().mockResolvedValue(undefined) },
    delivery: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          leg === null
            ? null
            : { id: 'leg-1', courierId: leg.courierId, lastLatitude: 24.7, lastLongitude: 46.6 },
        ),
      update: vi.fn().mockResolvedValue(undefined),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    codCollection: { create: vi.fn().mockResolvedValue(undefined) },
    courier: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    orderStatusEvent: { create: vi.fn().mockResolvedValue(undefined) },
    inventoryMovement: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  const prisma = {
    order: {
      findUnique: vi.fn().mockResolvedValue({ id: ORDER_ID, branchId: BRANCH }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(savedOrder()),
    },
    $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  };

  const notifications = { notify: vi.fn().mockResolvedValue(undefined) };
  const tracking = { onOrderStatusChanged: vi.fn().mockResolvedValue(undefined) };
  const settings = { driverCompensation: vi.fn().mockResolvedValue(compensation) };

  const service = new OrdersService(
    prisma as unknown as PrismaService,
    {} as InventoryService,
    settings as unknown as SettingsService,
    notifications as unknown as NotificationsService,
    tracking as unknown as TrackingService,
    {} as DeliveryVerificationService,
  );

  return { service, prisma, tx, notifications, settings };
}

/**
 * What a handover does to the money, which is the half of a delivery that no
 * status column can describe.
 *
 * The brief's rule - `DELIVERED != CASH_SETTLED` - is enforced by what these
 * tests assert is *absent* as much as by what is written: the order reaches
 * `delivered`, a debt is filed against a named driver, and `paymentStatus` is
 * left exactly where it was. Three separate facts, three separate places.
 */
describe('handing over a cash order', () => {
  let harness: ReturnType<typeof build>;

  beforeEach(() => {
    harness = build();
  });

  it('files the cash as a debt owed by the driver who took it', async () => {
    await harness.service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(harness.tx.codCollection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: ORDER_ID,
        branchId: BRANCH,
        courierId: COURIER,
        expectedAmount: 13_000,
        collectedAmount: 13_000,
      }),
    });
  });

  it('leaves the order unpaid, because the branch has not got the money yet', async () => {
    // The whole of PART 8 rests on this line. If `paymentStatus` moved to
    // `paid` here, the cash in the driver's pocket would be indistinguishable
    // from cash in the till and the outstanding list would always read zero.
    await harness.service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    const [{ data }] = harness.tx.order.update.mock.calls[0]!;
    expect(data).toEqual({ status: 'delivered', deliveredAt: expect.any(Date) });
    expect(data).not.toHaveProperty('paymentStatus');
  });

  it('writes the collection in the same transaction as the handover', async () => {
    // Not an aesthetic preference. A collection written afterwards could be
    // lost to a crash, leaving an order the system believes was handed over
    // with no record of the notes that changed hands.
    await harness.service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(harness.prisma.$transaction).toHaveBeenCalledOnce();
    expect(harness.tx.codCollection.create).toHaveBeenCalledOnce();
  });

  it('snapshots the pay at the rate in force, rather than leaving it derivable', async () => {
    // 500 + 50% of 1500. Stored on the leg so that next month's rate change
    // cannot silently rewrite what this delivery was worth.
    await harness.service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(harness.tx.delivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ driverEarning: 1_250 }),
      }),
    );
  });

  it('reads the rate before taking the row lock, not inside it', async () => {
    // A settings cache miss held under `FOR UPDATE` would serialise every
    // delivery in the branch behind one round trip.
    await harness.service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    const [readRate] = harness.settings.driverCompensation.mock.invocationCallOrder;
    const [openedTransaction] = harness.prisma.$transaction.mock.invocationCallOrder;
    expect(readRate).toBeLessThan(openedTransaction!);
  });
});

describe('handing over an order that was already paid for', () => {
  it('files no collection, because there is no debt to chase', async () => {
    // A card order was settled by the provider before the driver touched the
    // bag. A collection row here would put the customer's total on somebody's
    // outstanding list at midnight.
    const { service, tx } = build({ status: 'arrived', paymentMethod: 'card', total: 13_000 });

    await service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(tx.codCollection.create).not.toHaveBeenCalled();
  });

  it('still records the pay, because the driver drove either way', async () => {
    const { service, tx } = build({ status: 'arrived', paymentMethod: 'card', total: 13_000 });

    await service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(tx.delivery.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ driverEarning: 1_250 }) }),
    );
  });
});

describe('a cash order carried by somebody we do not employ', () => {
  it('files no collection against a leg with no courier on it', async () => {
    // An external rider's cash is reconciled with their provider. A row
    // attributed to nobody could never be settled, so it would sit on the
    // outstanding list forever accusing an empty chair.
    const { service, tx } = build(undefined, { courierId: null });

    await service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(tx.codCollection.create).not.toHaveBeenCalled();
  });

  it('files no collection for a pickup order, which has no leg at all', async () => {
    const { service, tx } = build(undefined, null);

    await service.act(manager, ORDER_ID, { action: 'mark_delivered' });

    expect(tx.delivery.update).not.toHaveBeenCalled();
    expect(tx.codCollection.create).not.toHaveBeenCalled();
  });
});

describe('a cash order that never gets handed over', () => {
  it('files no collection when the branch cancels it on the doorstep', async () => {
    // Cancelled from `arrived`: the driver was outside with the bag and nobody
    // answered. No money changed hands, so no debt exists, and the driver must
    // not appear on the branch's cash report for it.
    const { service, tx } = build();
    tx.inventoryMovement.count.mockResolvedValue(0);

    await service.act(manager, ORDER_ID, { action: 'cancel', reason: 'Customer unreachable' });

    expect(tx.codCollection.create).not.toHaveBeenCalled();
    expect(tx.delivery.update).not.toHaveBeenCalled();
  });

  it('files no collection on a failed delivery either', async () => {
    const { service, tx } = build();

    await service.act(manager, ORDER_ID, {
      action: 'mark_delivery_failed',
      reason: 'Nobody at the address',
    });

    expect(tx.codCollection.create).not.toHaveBeenCalled();
  });

  it('refuses the handover outright from a status it cannot leave', async () => {
    // And so writes nothing: the collection is inside the transaction that the
    // refusal aborts, which is why there is no state where a debt outlives a
    // rejected transition.
    const { service, tx } = build({ status: 'preparing', paymentMethod: 'cod', total: 13_000 });

    await expect(service.act(manager, ORDER_ID, { action: 'mark_delivered' })).rejects.toThrow();

    expect(tx.codCollection.create).not.toHaveBeenCalled();
  });
});
