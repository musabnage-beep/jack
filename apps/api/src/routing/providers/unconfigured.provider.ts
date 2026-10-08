import { Injectable } from '@nestjs/common';

import type { ProviderRouteResult, RouteProvider } from '../route-provider';

/**
 * The adapter for a deployment with no routing account.
 *
 * Not a stub and not a test double - this is the default, and it is the reason
 * `ROUTE_PROVIDER=none` is a legitimate production setting rather than something
 * `env.ts` refuses the way it refuses `PAYMENT_PROVIDER=mock`. The difference is
 * which way each one fails. A mock payment provider approves charges that never
 * happened, so shipping it would be a disaster. This reports that there is no
 * route, every client hides its ETA, and the delivery goes ahead exactly as it
 * did before PART 6: the driver has the address, the map, and the phone number.
 *
 * Which means a business that has not yet opened a Google Cloud account gets a
 * product with no ETA, rather than a product with a fabricated one.
 */
@Injectable()
export class UnconfiguredRouteProvider implements RouteProvider {
  readonly name = 'none';

  route(): Promise<ProviderRouteResult> {
    return Promise.resolve({ available: false, reason: 'not_configured' });
  }
}
