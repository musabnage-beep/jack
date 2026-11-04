import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';

import { Public } from '../auth/decorators';
import { PRIVACY_POLICY_HTML, PRIVACY_POLICY_UPDATED_AT } from './privacy-policy';

/**
 * The public legal pages.
 *
 * These are served by the API because the API is the only thing in this project
 * that already has a public hostname and a certificate. Both app stores require
 * a reachable privacy policy URL before they will accept a build, and standing
 * up a bucket, a distribution and a second DNS record to host one static page
 * is more infrastructure to own than one controller.
 *
 * Mounted outside the `/api/v1` prefix - see the `exclude` list in `main.ts` -
 * because this URL is typed by people and printed in store listings, and
 * `/api/v1/legal/privacy` reads like a mistake.
 */
// A document, not an endpoint: it shares no state with the API and should not
// spend the caller's request budget. Loading the policy must never be the reason
// a customer cannot ask for an OTP.
@SkipThrottle()
// Readable before anyone has an account - a store reviewer has no credentials,
// and neither does a customer deciding whether to sign up.
@Public()
// Keeps a page of HTML out of a JSON API's schema.
@ApiExcludeController()
@Controller('legal')
export class LegalController {
  @Get('privacy')
  // Immutable for an hour, and revalidated after that. The text changes a few
  // times a year, and a store reviewer refreshing the page should not be served
  // a week-old copy from a CDN.
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Last-Modified', new Date(PRIVACY_POLICY_UPDATED_AT).toUTCString())
  privacy(@Res() response: Response): void {
    // `type` rather than a raw header: it appends the charset, and an Arabic
    // page served as latin-1 is unreadable mojibake.
    response.type('html').send(PRIVACY_POLICY_HTML);
  }
}
