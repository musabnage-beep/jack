import type { NotificationPayload } from '@jack/contracts';

/**
 * The seam between this application and whoever actually rings a phone.
 *
 * Shaped like `PaymentProvider` and for the same reason: everything
 * vendor-specific - OAuth dances, JSON envelopes, the words Google uses for "that
 * handset is gone" - stops here, so the rules about *when* a driver is notified
 * stay testable without a Firebase project.
 *
 * One asymmetry with payments is worth stating. A push is a copy of something
 * already true in the database, so `send` never throws: a provider that is down
 * must not roll back an assignment that has already happened. Failure comes back
 * as data, and the worst case is a driver who finds the order by opening the app.
 */
export interface PushProvider {
  readonly name: string;

  /**
   * Delivers one payload to many handsets belonging to one person.
   *
   * Batched rather than called per token because a driver with a phone and a
   * tablet is one notification, not two, and because the failure that matters -
   * a token the vendor has retired - is reported per token and must come back
   * attributable.
   */
  send(tokens: readonly string[], payload: NotificationPayload): Promise<PushResult>;
}

export type PushResult = {
  delivered: number;
  /**
   * Tokens the vendor says will never work again, to be deleted.
   *
   * Only permanent rejections belong here. A timeout or a 503 is the vendor
   * having a bad minute and must leave the token alone; pruning on a transient
   * error is how an app goes permanently silent after one outage.
   */
  staleTokens: string[];
};

/** Injection token: the interface is a type and cannot be one at runtime. */
export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');
