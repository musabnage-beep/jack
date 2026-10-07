'use client';

import { useEffect, useState } from 'react';
import { isLocationStale } from '@jack/contracts';
import type { OrderTrackingDto } from '@jack/contracts';
import type { ReactNode } from 'react';

import { readTrackingFrame } from '../lib/tracking-frame';
import { relativeTime } from '../lib/format';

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
 * Nothing is ever interpolated. A position is drawn with its age attached, and
 * once past the server's own `staleAfterMs` it is labelled a last-known
 * position rather than a live one.
 */

/** How often the age on screen is recomputed while nothing new arrives. */
const TICK_MS = 10_000;

export function DriverTracking({
  streamPath,
  initial,
}: {
  /** Same-origin route handler that bridges the API's socket. */
  streamPath: string;
  /** The read the page already did, so the panel is drawn before it connects. */
  initial: OrderTrackingDto;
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
  const stale =
    at !== null &&
    now !== null &&
    isLocationStale({
      recordedAt: new Date(at.recordedAt),
      now: new Date(now),
      staleAfterMs: tracking.staleAfterMs,
    });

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

          {now !== null &&
            (stale ? (
              <p className="font-medium text-warning">
                آخر تحديث {relativeTime(at.recordedAt, now)} · آخر موقع معروف وليس موقعه الآن
              </p>
            ) : (
              <p className="font-medium text-success">يتم تحديث الموقع مباشرة</p>
            ))}

          {/* Offered only on a current fix. A link labelled "show on the map"
              beside a nine-minute-old reading hands someone a pin and lets them
              believe a driver is standing on it. */}
          {!stale && (
            <a
              href={`https://www.google.com/maps?q=${at.latitude},${at.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block font-medium text-text-link hover:underline"
            >
              عرض على الخريطة
            </a>
          )}
        </>
      )}
    </div>
  );
}
