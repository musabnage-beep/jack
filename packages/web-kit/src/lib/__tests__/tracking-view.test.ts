import { ROUTE_FRESH_FOR_MS } from '@jack/contracts';
import { describe, expect, it } from 'vitest';
import type { Coordinates, OrderTrackingDto } from '@jack/contracts';

import {
  ETA_UNAVAILABLE_LABELS,
  distanceLabel,
  etaLabel,
  mapExtent,
  trackingView,
} from '../tracking-view';

const NOW = Date.parse('2026-03-14T09:00:00.000Z');
const DRIVER: Coordinates = { latitude: 18.2164, longitude: 42.5053 };
const DOOR: Coordinates = { latitude: 18.2289, longitude: 42.5012 };
const STALE_AFTER_MS = 90_000;

function at(offsetMs: number): string {
  return new Date(NOW + offsetMs).toISOString();
}

function snapshot(over: Partial<OrderTrackingDto> = {}): OrderTrackingDto {
  return {
    orderId: 'ord_1',
    isTracking: true,
    driverName: 'محمد',
    location: { ...DRIVER, heading: null, speed: null, recordedAt: at(-10_000) },
    destination: DOOR,
    route: {
      available: true,
      route: {
        distanceMeters: 4_200,
        durationSeconds: 600,
        points: [DRIVER, { latitude: 18.222, longitude: 42.503 }, DOOR],
        computedAt: at(-30_000),
        originRecordedAt: at(-30_000),
      },
    },
    staleAfterMs: STALE_AFTER_MS,
    ...over,
  };
}

describe('a live delivery with everything present', () => {
  it('carries the driver, the door and the road between them', () => {
    const view = trackingView(snapshot(), NOW);

    expect(view.driver).toEqual(DRIVER);
    expect(view.destination).toEqual(DOOR);
    expect(view.line).toHaveLength(3);
    expect(view.stale).toBe(false);
  });

  it('counts the arrival time down from when the route was priced', () => {
    // Priced at 600s, thirty seconds ago. Anything other than 570 means the
    // panel is either frozen or ahead of itself.
    const view = trackingView(snapshot(), NOW);

    expect(view.eta).toEqual({
      kind: 'eta',
      remainingSeconds: 570,
      distanceMeters: 4_200,
      arriving: false,
    });
  });

  it('says he is arriving once the countdown is short enough to go to the door for', () => {
    const view = trackingView(
      snapshot({
        route: {
          available: true,
          route: {
            distanceMeters: 300,
            durationSeconds: 60,
            points: [DRIVER, DOOR],
            computedAt: at(-5_000),
            originRecordedAt: at(-5_000),
          },
        },
      }),
      NOW,
    );

    expect(view.eta.kind).toBe('eta');
    if (view.eta.kind === 'eta') expect(view.eta.arriving).toBe(true);
  });
});

describe('the fix going quiet', () => {
  it('marks a position older than the server\u2019s own window as stale', () => {
    const view = trackingView(
      snapshot({
        location: {
          ...DRIVER,
          heading: null,
          speed: null,
          recordedAt: at(-STALE_AFTER_MS - 1_000),
        },
      }),
      NOW,
    );

    // Still drawn - it is where he last was, which is true - but the component
    // renders it hollow and labels it a last-known position.
    expect(view.driver).toEqual(DRIVER);
    expect(view.stale).toBe(true);
  });

  it('obeys the window the server sent rather than one of its own', () => {
    const view = trackingView(
      snapshot({
        staleAfterMs: 10_000,
        location: { ...DRIVER, heading: null, speed: null, recordedAt: at(-30_000) },
      }),
      NOW,
    );

    expect(view.stale).toBe(true);
  });

  it('has no driver and no position when nothing has reported', () => {
    const view = trackingView(
      snapshot({ location: null, route: { available: false, reason: 'no_origin' } }),
      NOW,
    );

    expect(view.driver).toBeNull();
    expect(view.recordedAt).toBeNull();
    // Not stale. There is no reading to be stale, and saying "last updated" of a
    // position that never existed is a different and wronger claim.
    expect(view.stale).toBe(false);
  });
});

describe('refusing to show an arrival time', () => {
  it('passes the server\u2019s reason through untouched', () => {
    const view = trackingView(
      snapshot({ route: { available: false, reason: 'no_route_found' } }),
      NOW,
    );

    expect(view.eta).toEqual({ kind: 'none', reason: 'no_route_found' });
  });

  it('stops counting down rather than extrapolating past the route\u2019s window', () => {
    const view = trackingView(
      snapshot({
        route: {
          available: true,
          route: {
            distanceMeters: 4_200,
            durationSeconds: 600,
            points: [DRIVER, DOOR],
            computedAt: at(-ROUTE_FRESH_FOR_MS - 1_000),
            originRecordedAt: at(-ROUTE_FRESH_FOR_MS - 1_000),
          },
        },
      }),
      NOW,
    );

    // The alternative is showing 600s minus elapsed from a route priced before
    // the driver turned, which is a confident number about a journey that
    // changed shape.
    expect(view.eta).toEqual({ kind: 'none', reason: 'route_stale' });
  });

  it('draws no line of its own when no route was priced', () => {
    const view = trackingView(
      snapshot({ route: { available: false, reason: 'provider_unavailable' } }),
      NOW,
    );

    // A straight line between the two markers would look like a measurement.
    expect(view.line).toEqual([]);
  });

  it('has a distinct sentence for every reason there could be no route', () => {
    // Each one leads somewhere different: fix an address, ring the driver, or
    // wait. A shared "unavailable" would collapse all three.
    const sentences = Object.values(ETA_UNAVAILABLE_LABELS);

    expect(new Set(sentences).size).toBe(sentences.length);
    for (const sentence of sentences) expect(sentence.length).toBeGreaterThan(0);
  });
});

describe('the destination', () => {
  it('is null when the address has no usable coordinates, and nothing is substituted', () => {
    const view = trackingView(
      snapshot({ destination: null, route: { available: false, reason: 'no_destination' } }),
      NOW,
    );

    expect(view.destination).toBeNull();
    expect(view.eta).toEqual({ kind: 'none', reason: 'no_destination' });
  });
});

describe('what the map must keep in frame', () => {
  it('includes both ends and the road, so no fixed zoom has to be guessed', () => {
    const extent = mapExtent(trackingView(snapshot(), NOW));

    expect(extent).not.toBeNull();
    expect(extent).toHaveLength(5);
  });

  it('is just the driver when there is no destination and no route', () => {
    const extent = mapExtent(
      trackingView(
        snapshot({ destination: null, route: { available: false, reason: 'no_destination' } }),
        NOW,
      ),
    );

    expect(extent).toEqual([DRIVER]);
  });

  it('is null when there is nothing at all to look at', () => {
    const extent = mapExtent(
      trackingView(
        snapshot({
          location: null,
          destination: null,
          route: { available: false, reason: 'no_destination' },
        }),
        NOW,
      ),
    );

    // The signal not to render a map. An empty Google map centred on a default
    // is a picture of somewhere the order is not.
    expect(extent).toBeNull();
  });
});

describe('wording the numbers', () => {
  it('rounds the arrival to whole minutes, because nobody acts on seconds', () => {
    expect(etaLabel(570, 'en')).toBe('in 10 minutes');
  });

  it('says less than a minute rather than zero minutes', () => {
    expect(etaLabel(20)).toBe('أقل من دقيقة');
  });

  it('gives metres under a kilometre', () => {
    // "0.4 كم" reads as a rounding of something larger.
    expect(distanceLabel(420, 'en')).toBe('420 م');
  });

  it('gives one decimal of kilometres above it', () => {
    expect(distanceLabel(4_240, 'en')).toBe('4.2 كم');
  });

  it('switches unit exactly at a kilometre', () => {
    expect(distanceLabel(999, 'en')).toBe('999 م');
    expect(distanceLabel(1_000, 'en')).toBe('1 كم');
  });
});
