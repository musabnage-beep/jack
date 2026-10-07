import { createSign } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import type { NotificationPayload } from '@jack/contracts';

import { AppConfig } from '../../config/config.module';
import type { PushProvider, PushResult } from './push-provider';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** Renew a little before Google expires it, so no send races the clock. */
const TOKEN_SKEW_SECONDS = 60;

/**
 * Firebase Cloud Messaging, HTTP v1.
 *
 * Written against the REST API directly rather than through `firebase-admin`,
 * which pulls in a large dependency tree to do what amounts to signing a JWT and
 * posting some JSON. The whole integration is the two methods below.
 *
 * The flow is Google's standard service-account grant: sign a JWT with the
 * service account's private key, exchange it at the OAuth endpoint for an access
 * token good for an hour, and send that as a bearer token. The access token is
 * cached, because minting one costs a round trip and an assignment push is on the
 * critical path of a dispatcher's click.
 *
 * HTTP v1 has no multicast endpoint - the legacy batch send was retired - so a
 * driver with two handsets is two requests. They are issued concurrently and
 * settled independently, because one dead tablet must not stop the phone in the
 * driver's hand from ringing.
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  readonly name = 'fcm';

  private readonly logger = new Logger(FcmPushProvider.name);

  /** Cached OAuth token and the moment it stops being usable. */
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: AppConfig) {}

  async send(tokens: readonly string[], payload: NotificationPayload): Promise<PushResult> {
    if (tokens.length === 0) return { delivered: 0, staleTokens: [] };

    let accessToken: string;
    try {
      accessToken = await this.authorize();
    } catch (error) {
      // Nothing above this may fail because Google did. The assignment is
      // already committed; the driver will see it when they open the app.
      this.logger.error('FCM authorisation failed; no push sent', error);
      return { delivered: 0, staleTokens: [] };
    }

    const projectId = this.config.get('FCM_PROJECT_ID');
    const url = `https://fcm.googleapis.com/v1/projects/${String(projectId)}/messages:send`;

    const results = await Promise.all(
      tokens.map(async (token) => this.sendOne(url, accessToken, token, payload)),
    );

    return {
      delivered: results.filter((result) => result === 'delivered').length,
      staleTokens: tokens.filter((_, index) => results[index] === 'stale'),
    };
  }

  private async sendOne(
    url: string,
    accessToken: string,
    token: string,
    payload: NotificationPayload,
  ): Promise<'delivered' | 'stale' | 'failed'> {
    try {
      const response = await this.post(url, accessToken, {
        message: {
          token,
          notification: { title: payload.titleAr, body: payload.bodyAr },
          // Carried separately from `notification` so the app can route the tap
          // even when the OS, not Flutter, drew the banner.
          data: payload.data,
          android: {
            priority: 'HIGH',
            notification: {
              // An assignment competes with traffic, a helmet and a phone mount.
              // It gets its own channel so a driver can leave it loud while
              // silencing everything else.
              channel_id: 'jack_driver_orders',
              sound: 'default',
            },
          },
          apns: {
            headers: { 'apns-priority': '10' },
            payload: { aps: { sound: 'default', 'content-available': 1 } },
          },
        },
      });

      if (response.ok) return 'delivered';

      const body = await response.text();

      // 404 UNREGISTERED and 400 INVALID_ARGUMENT on the token are the only
      // permanent verdicts. Everything else - 429, 500, 503 - is Google having a
      // bad minute, and pruning on those is how an app goes silent after an
      // outage it had nothing to do with.
      if (response.status === 404 || body.includes('UNREGISTERED')) return 'stale';

      this.logger.warn(`FCM rejected a send (${String(response.status)}): ${body.slice(0, 300)}`);
      return 'failed';
    } catch (error) {
      this.logger.warn('FCM send failed', error);
      return 'failed';
    }
  }

  /**
   * Returns a usable access token, minting one only when the cached one is spent.
   *
   * Not locked. Two concurrent assignments may both mint a token at startup; the
   * cost is one wasted round trip and Google issues both happily, which is a far
   * better trade than serialising every push behind a mutex.
   */
  private async authorize(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.accessToken !== null && this.accessToken.expiresAt > now) {
      return this.accessToken.value;
    }

    const clientEmail = this.config.get('FCM_CLIENT_EMAIL');
    const privateKey = this.config.get('FCM_PRIVATE_KEY');
    if (clientEmail === undefined || privateKey === undefined) {
      throw new Error('FCM credentials are missing');
    }

    const assertion = signServiceAccountJwt(clientEmail, privateKey, now);

    const response = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`OAuth token exchange failed: ${String(response.status)}`);
    }

    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (typeof body.access_token !== 'string') {
      throw new Error('OAuth token exchange returned no access_token');
    }

    const lifetime = typeof body.expires_in === 'number' ? body.expires_in : 3600;
    this.accessToken = {
      value: body.access_token,
      expiresAt: now + lifetime - TOKEN_SKEW_SECONDS,
    };
    return body.access_token;
  }

  private async post(url: string, accessToken: string, body: unknown): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      // A push is best-effort and sits on a dispatcher's click. Ten seconds is
      // already longer than anyone should wait to be told an order was assigned.
      signal: AbortSignal.timeout(10_000),
    });
  }
}

/** Google's service-account grant: an RS256 JWT the token endpoint will trade. */
function signServiceAccountJwt(clientEmail: string, privateKey: string, now: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: clientEmail,
      scope: FCM_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: now,
      // One hour is the maximum Google accepts, and the token it returns is
      // short-lived regardless, so there is nothing to gain by asking for less.
      exp: now + 3600,
    }),
  );

  const signature = createSign('RSA-SHA256')
    .update(`${header}.${claims}`)
    .sign(privateKey, 'base64url');

  return `${header}.${claims}.${signature}`;
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}
