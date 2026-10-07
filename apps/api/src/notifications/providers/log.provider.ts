import { Injectable, Logger } from '@nestjs/common';
import type { NotificationPayload } from '@jack/contracts';

import type { PushProvider, PushResult } from './push-provider';

/**
 * The push provider for development and for the verification harness.
 *
 * It writes the notification to the log and reports it as delivered. That is a
 * lie in exactly one direction - nothing reaches a handset - and the environment
 * refuses to boot with this adapter selected in production for that reason.
 *
 * It never prunes a token. Pretending a token is stale would delete registrations
 * a developer is about to test with.
 */
@Injectable()
export class LogPushProvider implements PushProvider {
  readonly name = 'log';

  private readonly logger = new Logger(LogPushProvider.name);

  send(tokens: readonly string[], payload: NotificationPayload): Promise<PushResult> {
    this.logger.log(
      `push[${payload.type}] -> ${tokens.length} device(s): ${payload.titleAr} / ${payload.bodyAr}`,
    );
    return Promise.resolve({ delivered: tokens.length, staleTokens: [] });
  }
}
