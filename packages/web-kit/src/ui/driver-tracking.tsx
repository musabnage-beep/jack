'use client';

import { useEffect, useState } from 'react';
import type { OrderTrackingDto } from '@jack/contracts';
import type { ReactNode } from 'react';

import { DeliveryMap } from './delivery-map';
import {
  ETA_UNAVAILABLE_LABELS,
  distanceLabel,
  etaLabel,
  trackingView,
} from '../lib/tracking-view';
import { readTrackingFrame } from '../lib/tracking-frame';
import { relativeTime } from '../lib/format';
import type { TrackingView } from '../lib/tracking-view';

/**
 * Where the driver is, on the order a member of staff is looking at.
 *
 * The important difference from the customer's version of this: a dispatcher is
 * told when there is *nothing*. "Out for delivery, and the driver's phone has
 * not reported once" is not an empty state here - it is the fault report that
 * sends someone to ring the driver and ask whether the app is running. The
 * customer is shown no map in that situation because there is nothing they can
 * do about it; the person at the counter is shown the gap because there is.
 *
 * The same reasoning governs the arrival time. When there is none, this says
 * which of the several possible reasons it is, because they lead to different
 * actions: an address with no coordinates is someone's record to fix, a quiet
 * handset is a phone call to the driver, and an unreachable Directions API is
 * something to wait out. A single shared "غير متوفر" would hide which.
 *
 * Nothing is ever interpolated. A position is drawn with its age attached, and
 * once past the server's own `staleAfterMs` it is labelled a last-known
 * position rather than a live one. The coordinates and the arrival time are
 * rendered as text beside the map rather than only inside it, so that a missing
 * key or a blocked Google script costs the picture and nothing else.
 */

/** How often the age on screen is recomputed while nothing new arrives. */
const TICK_MS = 10_000;

export function DriverTracking({
  streamPath,
  initial,
  mapsApiKey,
}: {
  /** Same-origin route handler that bridges the API's socket. */
  streamPath: string;
  /** The read the page already did, so the panel is drawn before it connects. */
  initial: OrderTrackingDto;
  /**
   * `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`, read on the server and passed in.
   * Undefined drops the map and keeps everything else, which is the deployment
   * that has not bought a Maps key yet rather than an error.
   */
  mapsApiKey?: string;
}): ReactNode {
  const [tracking, setTracking] = useState<OrderTrackingDto>(initial);
  const [connected, setConnected] = useState(true);
  /**
   * Null until mounted, on purpose. Ages are computed from the clock, and a
   * server render and a hydration a second later would disagree about it - so
   * the freshness line is drawn once there is a browser clock to draw it from.
   */
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const tick = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      clearInterval(tick);
    };
  }, []);

  useEffect(() => {
    const source = new EventSource(streamPath);

    source.onmessage = (event: MessageEvent<string>) => {
      const frame = readTrackingFrame(event.data);
      if (frame === null) return;

      if (frame.kind === 'link') {
        setConnected(frame.connected);
        return;
      }

      setTracking(frame.tracking);
      // The window has shut. Closing here rather than letting the server's end
      // of the response do it is what stops `EventSource` reading a finished
      // delivery as a connection worth retrying every three seconds.
      if (!frame.tracking.isTracking) source.close();
    };

    // The stream is capped at the life of the token that opened it, so it ends
    // on its own every few minutes and is meant to be reopened. That is the
    // reconnection, and `EventSource` does it unaided.
    source.onerror = () => {
      setConnected(false);
    };

    return () => {
      source.close();
    };
  }, [streamPath]);

  if (!tracking.isTracking) return null;

  const at = tracking.location;
  /**
   * Built from the mounted clock only. Before hydration there is no honest answer
   * to "is this fix stale", so the whole freshness-dependent half of the panel -
   * including the map, whose stale marker is drawn hollow - waits one render
   * rather than guessing and correcting itself.
   */
  const view = now === null ? null : trackingView(tracking, now);

  return (
    <div className="space-y-md px-xl py-lg text-sm">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <p className="font-semibold text-text-primary">{tracking.driverName ?? 'المندوب'}</p>
        {!connected && (
          <span className="rounded-md bg-warning-surface px-sm py-xxs text-xs font-medium text-warning">
            انقطع البث من الخادم
          </span>
        )}
      </div>

      {at === null ? (
        // The actionable gap. The order has left the branch, so the driver's app
        // should be reporting; that it is not is worth a phone call.
        <p
          role="status"
          className="rounded-md bg-warning-surface px-md py-sm font-medium text-warning"
        >
          لم يصل أي تحديث لموقع المندوب بعد. تحقّق من تشغيل تطبيق المندوب وأذونات الموقع.
        </p>
      ) : (
        <>
          <p dir="ltr" className="font-mono text-text-primary">
            {at.latitude.toFixed(5)}, {at.longitude.toFixed(5)}
          </p>

          {view !== null &&
            now !== null &&
            (view.stale ? (
              <p className="font-medium text-warning">
                آخر تحديث {relativeTime(at.recordedAt, now)} · آخر موقع معروف وليس موقعه الآن
              </p>
            ) : (
              <p className="font-medium text-success">يتم تحديث الموقع مباشرة</p>
            ))}

          {view !== null && <Eta view={view} />}

          {/* Offered only on a current fix. A link labelled "show on the map"
              beside a nine-minute-old reading hands someone a pin and lets them
              believe a driver is standing on it. */}
          {view !== null && !view.stale && (
            <a
              href={`https://www.google.com/maps?q=${at.latitude},${at.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block font-medium text-text-link hover:underline"
            >
              فتح الموقع في خرائط Google
            </a>
          )}
        </>
      )}

      {tracking.destination === null && (
        // Said even when there is no driver position yet, because this one is
        // fixable from the counter and the sooner someone sees it the better.
        <p role="status" className="font-medium text-warning">
          عنوان التوصيل لا يحتوي على إحداثيات، لذلك لا يمكن رسم المسار أو حساب وقت الوصول.
        </p>
      )}

      {view !== null && <DeliveryMap apiKey={mapsApiKey} view={view} />}
    </div>
  );
}

/**
 * The arrival time, or the reason there is not one.
 *
 * Split out because the two branches are the same size and the interesting rule
 * is that the second one exists at all: the panel never simply omits the ETA,
 * because an omission reads as "still loading" and invites someone to wait for a
 * number that is not coming.
 */
function Eta({ view }: { view: TrackingView }): ReactNode {
  if (view.eta.kind === 'none') {
    return <p className="text-text-secondary">{ETA_UNAVAILABLE_LABELS[view.eta.reason]}</p>;
  }

  return (
    <p className={view.eta.arriving ? 'font-semibold text-success' : 'text-text-primary'}>
      {view.eta.arriving ? 'يقترب من العنوان' : `الوصول ${etaLabel(view.eta.remainingSeconds)}`}
      {' · '}
      {distanceLabel(view.eta.distanceMeters)} على الطريق
    </p>
  );
}
