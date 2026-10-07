import type { PaymentMethod, PaymentStatus } from '@jack/contracts';

/**
 * The seam between this application and whoever actually moves the money.
 *
 * Everything provider-specific - HTTP shapes, signature algorithms, the words a
 * provider uses for "captured" - stops at this interface. The payments service
 * above it deals only in the vocabulary below, so changing provider is a matter
 * of writing one more adapter rather than editing the rules about money.
 */
export interface PaymentProvider {
  /** Identifies rows this adapter created. Stored on every payment. */
  readonly name: string;

  /** Safe to hand to a client, or null when the provider has no such concept. */
  publishableKey(): string | null;

  /**
   * Asks the provider to prepare a charge. Returns where to send the customer;
   * the money has not moved yet and the payment is still `pending`.
   */
  createPayment(request: CreatePaymentRequest): Promise<CreatedPayment>;

  /**
   * Whether a webhook body genuinely came from the provider.
   *
   * Takes the **raw** bytes, because a signature is over what was sent, not over
   * what JSON.parse and JSON.stringify would make of it.
   */
  verifySignature(rawBody: string, signature: string | undefined): boolean;

  /** Reads a verified webhook body into the vocabulary above. */
  parseEvent(payload: unknown): ProviderEvent | null;

  refund(request: RefundRequest): Promise<ProviderRefund>;
}

export type CreatePaymentRequest = {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  /** Halalas. Taken from the order, never from the client. */
  amount: number;
  currency: string;
  method: PaymentMethod;
  description: string;
  returnUrl: string | null;
};

export type CreatedPayment = {
  providerPaymentId: string;
  providerStatus: string;
  /** Null when the method completes without sending the customer anywhere. */
  redirectUrl: string | null;
};

/** A provider announcement, already translated into this system's terms. */
export type ProviderEvent = {
  /** Deduplication key. The same id twice is the same event twice. */
  eventId: string;
  eventType: string;
  providerPaymentId: string;
  status: PaymentStatus;
  providerStatus: string;
  failureCode: string | null;
  failureMessage: string | null;
};

export type RefundRequest = {
  providerPaymentId: string;
  /** Halalas. */
  amount: number;
  reason: string;
};

export type ProviderRefund = {
  providerRefundId: string;
  /** Some providers settle a refund immediately, others queue it. */
  status: PaymentStatus;
};

/** Injection token: the interface is a type and cannot be one at runtime. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
