import { ApiError } from '@jack/web-kit';
import { apiRequest, trackingStream } from '@jack/web-kit/server';
import type { OrderTrackingDto } from '@jack/contracts';

import { readSession } from '@/lib/session';

/**
 * The dashboard's end of a driver's live position.
 *
 * The browser opens this with an `EventSource` and sends nothing but the session
 * cookie it cannot read. Everything past that point happens here: the access
 * token is taken out of the cookie, the API is asked whether this person may
 * watch this order at all, and only then is a socket opened on their behalf. The
 * token and the API's address never leave this process.
 *
 * Authorisation is not re-implemented, and being an admin is not assumed here
 * either. The REST read below runs `OrderAudienceService` server-side - the same
 * object the socket gateway asks before it admits anyone to an order's room - so
 * this handler grants exactly what the API would grant and nothing more.
 */
export const dynamic = 'force-dynamic';
// Holding a socket for the length of a delivery needs a long-lived Node process,
// not an edge invocation.
export const runtime = 'nodejs';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const session = await readSession();
  // A plain 401 rather than the redirect a page would do: `EventSource` cannot
  // follow one usefully, and the surrounding page has already been through the
  // middleware that would have sent them to sign in.
  if (session === null) return new Response(null, { status: 401 });

  let snapshot: OrderTrackingDto;
  try {
    snapshot = await apiRequest<OrderTrackingDto>(`/orders/${id}/tracking`, session.accessToken);
  } catch (error) {
    return new Response(null, { status: error instanceof ApiError ? error.status : 502 });
  }

  return new Response(
    trackingStream({
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      orderId: id,
      snapshot,
      signal: request.signal,
    }),
    {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        // nginx buffers a response until it has a chunk worth forwarding, which
        // on a stream of one small frame per fix means the map updates in bursts
        // of several minutes or not at all.
        'x-accel-buffering': 'no',
      },
    },
  );
}
