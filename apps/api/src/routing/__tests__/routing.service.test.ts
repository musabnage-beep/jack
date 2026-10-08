import { ROUTE_ORIGIN_MAX_AGE_MS, ROUTE_RECOMPUTE_INTERVAL_MS } from '@jack/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Coordinates } from '@jack/contracts';

import { RoutingService } from '../routing.service';
import type { ProviderRouteResult, RouteProvider } from '../route-provider';

const ORDER = 'ord_1';
const DRIVER: Coordinates = { latitude: 24.7136, longitude: 46.6753 };
const DOOR: Coordinates = { latitude: 24.72, longitude: 46.68 };

function priced(durationSeconds = 600): ProviderRouteResult {
  return {
    available: true,
    route: {
      distanceMeters: 4_000,
      durationSeconds,
      points: [DRIVER, DOOR],
      computedAt: new Date().toISOString(),
      originRecordedAt: new Date().toISOString(),
    },
  };
}

function build(answer: ProviderRouteResult = priced()) {
  const route = vi.fn<RouteProvider['route']>().mockResolvedValue(answer);
  const provider: RouteProvider = { name: 'fake', route };
  return { service: new RoutingService(provider), route };
}

/** The happy path, and the arguments the adapter is handed. */
describe('pricing a live delivery', () => {
  it('asks the provider and returns what it said', async () => {
    const { service, route } = build();
    const now = new Date();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: now,
      destination: DOOR,
      now,
    });

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.distanceMeters).toBe(4_000);
    expect(route).toHaveBeenCalledWith({
      origin: DRIVER,
      destination: DOOR,
      originRecordedAt: now,
    });
  });
});

/**
 * Three filters sit in front of the adapter and all of them exist to avoid
 * spending money to be told something we already knew.
 */
describe('refusing to call the provider', () => {
  it('does not route to an address with no coordinates', async () => {
    const { service, route } = build();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: new Date(),
      destination: null,
    });

    expect(result).toEqual({ available: false, reason: 'no_destination' });
    expect(route).not.toHaveBeenCalled();
  });

  it('does not route to null island', async () => {
    // The point of validating a snapshot rather than trusting it: an unset
    // column would otherwise buy a route to the Atlantic.
    const { service, route } = build();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: new Date(),
      destination: { latitude: 0, longitude: 0 },
    });

    expect(result).toEqual({ available: false, reason: 'no_destination' });
    expect(route).not.toHaveBeenCalled();
  });

  it('reports no origin when the handset has not reported yet', async () => {
    const { service, route } = build();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: null,
      originRecordedAt: null,
      destination: DOOR,
    });

    expect(result).toEqual({ available: false, reason: 'no_origin' });
    expect(route).not.toHaveBeenCalled();
  });

  it('refuses to route from a position the driver has long left', async () => {
    const { service, route } = build();
    const now = new Date();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: new Date(now.getTime() - ROUTE_ORIGIN_MAX_AGE_MS - 1_000),
      destination: DOOR,
      now,
    });

    // Named separately from `no_origin`, because a dispatcher reading this wants
    // to know the phone has gone quiet rather than never spoke.
    expect(result).toEqual({ available: false, reason: 'origin_stale' });
    expect(route).not.toHaveBeenCalled();
  });

  it('refuses a driver position that is not a place in this country', async () => {
    const { service, route } = build();

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: { latitude: 0, longitude: 0 },
      originRecordedAt: new Date(),
      destination: DOOR,
    });

    expect(result).toEqual({ available: false, reason: 'no_origin' });
    expect(route).not.toHaveBeenCalled();
  });
});

describe('the cache, which exists because Directions bills per call', () => {
  it('serves a second read from the first call', async () => {
    const { service, route } = build();
    const now = new Date();
    const args = {
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: now,
      destination: DOOR,
      now,
    };

    await service.forDelivery(args);
    await service.forDelivery(args);

    expect(route).toHaveBeenCalledTimes(1);
  });

  it('re-prices once the interval has passed', async () => {
    const { service, route } = build();
    const first = new Date();

    await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: first,
      destination: DOOR,
      now: first,
    });

    const later = new Date(first.getTime() + ROUTE_RECOMPUTE_INTERVAL_MS + 1_000);
    await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: later,
      destination: DOOR,
      now: later,
    });

    expect(route).toHaveBeenCalledTimes(2);
  });

  it('re-prices early when the driver has turned off the road', async () => {
    const { service, route } = build();
    const now = new Date();

    await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: now,
      destination: DOOR,
      now,
    });

    // Roughly a kilometre on: the drawn line is now the wrong shape, not merely
    // priced a moment ago, so waiting out the interval would show a wrong route.
    await service.forDelivery({
      orderId: ORDER,
      origin: { latitude: DRIVER.latitude + 0.01, longitude: DRIVER.longitude },
      originRecordedAt: now,
      destination: DOOR,
      now,
    });

    expect(route).toHaveBeenCalledTimes(2);
  });

  it('keeps one entry per order, not one per fix', async () => {
    const { service } = build();
    const now = new Date();

    for (let i = 0; i < 5; i++) {
      await service.forDelivery({
        orderId: ORDER,
        origin: DRIVER,
        originRecordedAt: now,
        destination: DOOR,
        now,
      });
    }

    expect(service.cached).toBe(1);
  });
});

describe('when the provider cannot answer', () => {
  it('passes the reason through rather than inventing an ETA', async () => {
    const { service } = build({ available: false, reason: 'provider_unavailable' });

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: new Date(),
      destination: DOOR,
    });

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('distinguishes "no road there" from "Google is down"', async () => {
    const { service } = build({ available: false, reason: 'no_route_found' });

    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: new Date(),
      destination: DOOR,
    });

    // Two different phone calls for a dispatcher: fix the address, or wait.
    expect(result).toEqual({ available: false, reason: 'no_route_found' });
  });

  it('drops the route it was holding instead of serving it past its window', async () => {
    const route = vi
      .fn<RouteProvider['route']>()
      .mockResolvedValueOnce(priced())
      .mockResolvedValue({ available: false, reason: 'provider_unavailable' });
    const service = new RoutingService({ name: 'fake', route });

    const first = new Date();
    await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: first,
      destination: DOOR,
      now: first,
    });
    expect(service.cached).toBe(1);

    const later = new Date(first.getTime() + ROUTE_RECOMPUTE_INTERVAL_MS + 1_000);
    const result = await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: later,
      destination: DOOR,
      now: later,
    });

    // Serving the old one would be an ETA priced from a position the driver left
    // half a minute ago, presented as current.
    expect(result.available).toBe(false);
    expect(service.cached).toBe(0);
  });
});

describe('ending a delivery', () => {
  it('forgets the route, so a reassigned order cannot serve the old journey', async () => {
    const { service } = build();
    const now = new Date();

    await service.forDelivery({
      orderId: ORDER,
      origin: DRIVER,
      originRecordedAt: now,
      destination: DOOR,
      now,
    });
    expect(service.cached).toBe(1);

    service.forget(ORDER);

    expect(service.cached).toBe(0);
  });

  it('is safe to forget an order it never priced', () => {
    const { service } = build();
    expect(() => {
      service.forget('never-seen');
    }).not.toThrow();
  });
});
