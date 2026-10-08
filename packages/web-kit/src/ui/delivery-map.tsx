// Declared here rather than in a tsconfig `types` array because both Next apps
// compile this file from source and neither has `@types/google.maps` of its own.
// A reference on the one file that touches the global `google` namespace keeps
// the requirement next to the usage.
/// <reference types="google.maps" />
'use client';

import { APIProvider, Map, Marker, useMap } from '@vis.gl/react-google-maps';
import { useEffect } from 'react';
import type { Coordinates } from '@jack/contracts';
import type { ReactNode } from 'react';

import { mapExtent } from '../lib/tracking-view';
import type { TrackingView } from '../lib/tracking-view';

/**
 * The delivery drawn on Google's own tiles.
 *
 * Google's rather than anyone else's because its terms forbid putting Directions
 * data - the route line and the ETA beside it - on a competitor's map, and those
 * numbers are the whole point of the panel. That constraint is why this is the
 * one place in either dashboard where the browser talks to a third party
 * directly, and therefore the one deliberate `NEXT_PUBLIC_` variable in the
 * project.
 *
 * It renders nothing of its own accord. Every marker and every line comes from a
 * `TrackingView`, which has already decided what is honest to show; if there is
 * nothing to show this returns null rather than an empty map centred on a
 * default, because a map centred on a default is a picture of somewhere the
 * order is not.
 *
 * A missing key is not an error here. The dashboard renders the coordinates and
 * the ETA in text without it, and the brief is explicit that an unavailable map
 * must not break the delivery - so the caller is expected to keep showing the
 * numbers whatever this component decides.
 */

/** Dropped on the first render only; afterwards the extent follows the driver. */
const INITIAL_ZOOM = 14;

export function DeliveryMap({
  apiKey,
  view,
  className = 'h-[320px] w-full overflow-hidden rounded-md',
}: {
  /** `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`. Undefined means render nothing. */
  apiKey: string | undefined;
  view: TrackingView;
  className?: string;
}): ReactNode {
  const extent = mapExtent(view);
  if (apiKey === undefined || apiKey.length === 0 || extent === null) return null;

  return (
    <div className={className}>
      <APIProvider apiKey={apiKey}>
        <Map
          defaultCenter={toLatLng(extent[0])}
          defaultZoom={INITIAL_ZOOM}
          gestureHandling="greedy"
          disableDefaultUI
          zoomControl
          // Advanced markers need a map ID; the classic `Marker` used below does
          // not, which keeps this working without a Cloud console style defined.
          mapTypeId="roadmap"
        >
          <Fitted extent={extent} />
          {view.line.length >= 2 && <RouteLine points={view.line} />}
          {view.destination !== null && (
            <Marker position={toLatLng(view.destination)} title="عنوان التوصيل" />
          )}
          {view.driver !== null && (
            <Marker
              position={toLatLng(view.driver)}
              title={view.stale ? 'آخر موقع معروف للمندوب' : 'موقع المندوب الآن'}
              // Hollow while stale. The marker still belongs on the map - it is
              // where the driver last was, which is real - but it must not look
              // like the solid pin that means "he is here now".
              opacity={view.stale ? 0.45 : 1}
            />
          )}
        </Map>
      </APIProvider>
    </div>
  );
}

/**
 * Keeps both ends of the journey in frame as the driver moves.
 *
 * Fitting a bounding box rather than centring on the driver at a fixed zoom: the
 * two ends of a delivery are four hundred metres apart on one order and fourteen
 * kilometres on the next, and any single zoom level is wrong for one of them.
 */
function Fitted({ extent }: { extent: Coordinates[] }): null {
  const map = useMap();

  useEffect(() => {
    if (map === null) return;

    const bounds = new google.maps.LatLngBounds();
    for (const point of extent) bounds.extend(toLatLng(point));

    if (extent.length === 1) {
      // A box around a single point has zero size, and fitting it zooms to the
      // maximum - a street-level view of one pin with no context at all.
      map.setCenter(bounds.getCenter());
      map.setZoom(INITIAL_ZOOM);
      return;
    }

    map.fitBounds(bounds, 48);
  }, [map, extent]);

  return null;
}

/**
 * The road, as Directions drew it.
 *
 * A `Polyline` is created imperatively because it is not a DOM node and has no
 * declarative equivalent in the React wrapper. It is removed on every change
 * rather than mutated: a route is recomputed as a whole, and reusing the object
 * would leave the previous path on screen for a frame.
 */
function RouteLine({ points }: { points: Coordinates[] }): null {
  const map = useMap();

  useEffect(() => {
    if (map === null) return;

    const line = new google.maps.Polyline({
      map,
      path: points.map(toLatLng),
      strokeOpacity: 0.85,
      strokeWeight: 5,
    });

    return () => {
      line.setMap(null);
    };
  }, [map, points]);

  return null;
}

function toLatLng(point: Coordinates): google.maps.LatLngLiteral {
  return { lat: point.latitude, lng: point.longitude };
}
