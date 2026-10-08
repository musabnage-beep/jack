import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinates } from '@jack/contracts';

import { GoogleRouteProvider, decodePolyline } from '../google.provider';
import type { AppConfig } from '../../../config/config.module';
import type { RouteRequest } from '../../route-provider';

const ORIGIN: Coordinates = { latitude: 24.7136, longitude: 46.6753 };
const DESTINATION: Coordinates = { latitude: 24.72, longitude: 46.68 };
const RECORDED_AT = new Date('2026-10-08T09:00:00.000Z');

const REQUEST: RouteRequest = {
  origin: ORIGIN,
  destination: DESTINATION,
  originRecordedAt: RECORDED_AT,
};

/**
 * Only the four keys this adapter reads. Typed as a partial of the real
 * environment so that renaming a key here is a compile error rather than a test
 * that silently stops exercising anything.
 */
type Settings = {
  GOOGLE_MAPS_SERVER_KEY: string | undefined;
  GOOGLE_DIRECTIONS_URL: string;
  ROUTE_TIMEOUT_MS: number;
};

function build(overrides: Partial<Settings> = {}) {
  const settings: Settings = {
    GOOGLE_MAPS_SERVER_KEY: 'test-key',
    GOOGLE_DIRECTIONS_URL: 'https://maps.example.test/directions/json',
    ROUTE_TIMEOUT_MS: 4_000,
    ...overrides,
  };

  const config = {
    get: (key: keyof Settings) => settings[key],
  } as unknown as AppConfig;

  return new GoogleRouteProvider(config);
}

/** A Directions reply, as a `fetch` would hand it back. */
function replies(body: unknown, status = 200) {
  const fetched = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

function directions(legs: unknown[], extra: Record<string, unknown> = {}) {
  return { status: 'OK', routes: [{ legs, ...extra }] };
}

function leg(distanceMeters: number, durationSeconds: number) {
  return { distance: { value: distanceMeters }, duration: { value: durationSeconds } };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-08T09:01:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('asking Google for a route', () => {
  it('returns the distance and duration it was given', async () => {
    replies(directions([leg(4_200, 615)]));

    const result = await build().route(REQUEST);

    expect(result).toEqual({
      available: true,
      route: {
        distanceMeters: 4_200,
        durationSeconds: 615,
        points: [ORIGIN, DESTINATION],
        computedAt: '2026-10-08T09:01:00.000Z',
        originRecordedAt: RECORDED_AT.toISOString(),
      },
    });
  });

  it('asks for driving directions priced against the road as it is now', async () => {
    const fetched = replies(directions([leg(4_200, 615)]));

    await build().route(REQUEST);

    const [target] = fetched.mock.calls[0] as [URL];
    expect(target.origin + target.pathname).toBe('https://maps.example.test/directions/json');
    expect(target.searchParams.get('origin')).toBe('24.7136,46.6753');
    expect(target.searchParams.get('destination')).toBe('24.72,46.68');
    expect(target.searchParams.get('mode')).toBe('driving');
    // Without this the duration is a timetable average, and so optimistic in
    // city traffic that every ETA we show would be early.
    expect(target.searchParams.get('departure_time')).toBe('now');
    expect(target.searchParams.get('key')).toBe('test-key');
  });

  it('stamps the route with our clock, not the provider\u2019s', async () => {
    // A provider clock running fast would otherwise make a route look fresher
    // than it is, and every freshness rule compares `computedAt` to our `now`.
    replies({
      status: 'OK',
      routes: [{ legs: [leg(4_200, 615)] }],
      // Deliberately a field Google does not send, to show nothing reads it.
      computedAt: '2030-01-01T00:00:00.000Z',
    });

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.computedAt).toBe('2026-10-08T09:01:00.000Z');
  });

  it('prefers the journey priced in traffic over the usual one', async () => {
    replies(
      directions([
        {
          distance: { value: 4_200 },
          duration: { value: 400 },
          duration_in_traffic: { value: 900 },
        },
      ]),
    );

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.durationSeconds).toBe(900);
  });

  it('falls back to the usual duration when traffic data is absent', async () => {
    replies(directions([leg(4_200, 400)]));

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.durationSeconds).toBe(400);
  });

  it('sums the legs, so a waypoint could be added without silently halving an ETA', async () => {
    replies(directions([leg(1_000, 120), leg(2_500, 300)]));

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.route.distanceMeters).toBe(3_500);
      expect(result.route.durationSeconds).toBe(420);
    }
  });
});

describe('when the reply cannot be trusted', () => {
  it('reports no route when Google says there is no road there', async () => {
    replies({ status: 'ZERO_RESULTS', routes: [] });

    const result = await build().route(REQUEST);

    // Google was reached and answered. The address is the problem, not the API.
    expect(result).toEqual({ available: false, reason: 'no_route_found' });
  });

  it.each(['OVER_QUERY_LIMIT', 'REQUEST_DENIED', 'INVALID_REQUEST', 'UNKNOWN_ERROR'])(
    'reports the provider unavailable on %s',
    async (status) => {
      replies({ status, routes: [] });

      const result = await build().route(REQUEST);

      expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
    },
  );

  it('does not read a route out of an HTTP error page', async () => {
    replies({ status: 'OK', routes: [{ legs: [leg(4_200, 615)] }] }, 503);

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('voids the route when a leg has no distance', async () => {
    // A truncated body that still parses would otherwise become `undefined`
    // metres, and `undefined` metres renders on a dispatcher's screen.
    replies(directions([{ duration: { value: 615 } }]));

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('voids the route when a leg has no duration', async () => {
    replies(directions([{ distance: { value: 4_200 } }]));

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('voids the route when a distance is not a finite number', async () => {
    replies(directions([{ distance: { value: 'four kilometres' }, duration: { value: 615 } }]));

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('refuses a body that is not an object at all', async () => {
    replies('service temporarily unavailable');

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('refuses an OK reply carrying no routes', async () => {
    replies({ status: 'OK', routes: [] });

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'no_route_found' });
  });

  it('refuses an OK route carrying no legs', async () => {
    replies(directions([]));

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('treats a network failure as the provider being unavailable, not an exception', async () => {
    // Nothing above this adapter catches, by design: a missing ETA must never be
    // the thing that fails a delivery.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));

    const result = await build().route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'provider_unavailable' });
  });

  it('reports not_configured rather than calling out without a key', async () => {
    const fetched = replies(directions([leg(4_200, 615)]));

    const result = await build({ GOOGLE_MAPS_SERVER_KEY: undefined }).route(REQUEST);

    expect(result).toEqual({ available: false, reason: 'not_configured' });
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('the line on the map', () => {
  it('draws the roads Google returned', async () => {
    replies(
      directions([leg(4_200, 615)], {
        overview_polyline: { points: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' },
      }),
    );

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.route.points).toEqual([
        { latitude: 38.5, longitude: -120.2 },
        { latitude: 40.7, longitude: -120.95 },
        { latitude: 43.252, longitude: -126.453 },
      ]);
    }
  });

  it('falls back to a straight line rather than discarding a correct ETA', async () => {
    // Wrong about the roads, right about the numbers beside them - and the
    // numbers are what people act on. Never the other way round.
    replies(directions([leg(4_200, 615)], { overview_polyline: { points: 42 } }));

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.points).toEqual([ORIGIN, DESTINATION]);
  });

  it('falls back when the polyline decodes to a single point', async () => {
    replies(directions([leg(4_200, 615)], { overview_polyline: { points: '_p~iF~ps|U' } }));

    const result = await build().route(REQUEST);

    expect(result.available).toBe(true);
    if (result.available) expect(result.route.points).toEqual([ORIGIN, DESTINATION]);
  });
});

describe('decoding a polyline', () => {
  it('reads the published example', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { latitude: 38.5, longitude: -120.2 },
      { latitude: 40.7, longitude: -120.95 },
      { latitude: 43.252, longitude: -126.453 },
    ]);
  });

  it('reads nothing out of an empty string', () => {
    expect(decodePolyline('')).toEqual([]);
  });

  it('stops at a value the string ran out mid-way through, rather than throwing', () => {
    // `_p~iF` is a complete latitude; what follows is a continuation byte with no
    // continuation. Fewer points is a fallback the caller handles; an exception
    // thrown out of here would take the ETA with it.
    const points = decodePolyline('_p~iF~');

    expect(points).toEqual([]);
  });

  it('drops a trailing latitude with no longitude', () => {
    const points = decodePolyline('_p~iF~ps|U_ulL');

    expect(points).toEqual([{ latitude: 38.5, longitude: -120.2 }]);
  });
});
