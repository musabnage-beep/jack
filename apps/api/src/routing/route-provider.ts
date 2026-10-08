import type { Coordinates, RouteDto, RouteUnavailableReason } from '@jack/contracts';

/**
 * The seam between this application and whoever prices a journey.
 *
 * Google is named in exactly one file behind this interface, which is what the
 * plan's B3 decision promised when it recorded the switch from OpenStreetMap:
 * reversing it is one more adapter, not an edit to the rules about ETAs.
 *
 * The important part of the contract is the return type. An adapter may not
 * throw to mean "no route", and it may not return a guess. It returns either a
 * priced journey or a reason there isn't one, so the failure path is as typed as
 * the success path and no caller can fall into inventing a number. An adapter
 * that cannot reach its provider reports `provider_unavailable`; one that reached
 * it and was told there is no road reports `no_route_found`. Those are different
 * facts and a dispatcher chasing a late order wants to know which.
 */
export const ROUTE_PROVIDER = Symbol('ROUTE_PROVIDER');

export interface RouteProvider {
  /** Identifies the adapter in logs. */
  readonly name: string;

  /**
   * Prices one journey by road.
   *
   * Both coordinates have already been validated by the service above; an
   * adapter does not re-check them and does not substitute a default for one it
   * dislikes.
   */
  route(request: RouteRequest): Promise<ProviderRouteResult>;
}

export type RouteRequest = {
  origin: Coordinates;
  destination: Coordinates;
  /** When the origin fix was taken on the device, copied onto the result. */
  originRecordedAt: Date;
};

/**
 * What an adapter made of the request.
 *
 * Deliberately the same shape as the `RouteResult` clients receive, minus the
 * reasons only the service above can produce - an adapter is never the thing
 * that discovers an address has no coordinates.
 */
export type ProviderRouteResult =
  | { available: true; route: RouteDto }
  | {
      available: false;
      reason: Extract<
        RouteUnavailableReason,
        'provider_unavailable' | 'no_route_found' | 'not_configured'
      >;
    };
