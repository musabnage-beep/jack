import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { PaymentStatus } from '@jack/contracts';

import { AppConfig } from '../../config/config.module';
import type {
  CreatePaymentRequest,
  CreatedPayment,
  PaymentProvider,
  ProviderEvent,
  ProviderRefund,
  RefundRequest,
} from './payment-provider';

/**
 * A payment provider for development and for the verification harness.
 *
 * It performs no network call and moves no money. What it does provide is a
 * real signature check, so the webhook path exercised in development is the same
 * code that will face the live provider - the environment refuses to boot with
 * this adapter selected in production.
 */
@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';

  constructor(private readonly config: AppConfig) {}

  publishableKey(): string | null {
    return 'pk_test_mock';
  }

  createPayment(request: CreatePaymentRequest): Promise<CreatedPayment> {
    // Derived from the payment id rather than random, so a retried call for the
    // same payment cannot end up pointing at two different provider charges.
    return Promise.resolve({
      providerPaymentId: `mock_${request.paymentId}`,
      providerStatus: 'initiated',
      redirectUrl: `${this.config.get('MOYASAR_API_URL')}/mock/checkout/${request.paymentId}`,
    });
  }

  /**
   * HMAC-SHA256 over the exact bytes received.
   *
   * Re-serialising the parsed body first would be a different string, and would
   * make a valid signature fail for reasons that have nothing to do with intent.
   */
  verifySignature(rawBody: string, signature: string | undefined): boolean {
    if (signature === undefined || signature.length === 0) return false;

    const secret = this.config.get('MOYASAR_WEBHOOK_SECRET');
    if (secret === undefined) return false;

    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const provided = Buffer.from(signature, 'utf8');
    const wanted = Buffer.from(expected, 'utf8');

    // Length must be compared first: timingSafeEqual throws on a mismatch.
    return provided.length === wanted.length && timingSafeEqual(provided, wanted);
  }

  parseEvent(payload: unknown): ProviderEvent | null {
    return parseMoyasarShapedEvent(payload);
  }

  refund(_request: RefundRequest): Promise<ProviderRefund> {
    return Promise.resolve({
      providerRefundId: `mock_refund_${randomUUID()}`,
      // The real provider confirms a refund by webhook; this one has nobody to
      // wait for, so it reports the money as already returned.
      status: 'refunded',
    });
  }
}

/**
 * Reads the webhook envelope both adapters use.
 *
 * The mock deliberately speaks the provider's dialect so that development
 * exercises the same parsing code the live integration will.
 */
export function parseMoyasarShapedEvent(payload: unknown): ProviderEvent | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const body = payload as Record<string, unknown>;

  const data = body['data'];
  if (typeof data !== 'object' || data === null) return null;
  const payment = data as Record<string, unknown>;

  const providerPaymentId = payment['id'];
  const providerStatus = payment['status'];
  const eventId = body['id'];
  if (
    typeof providerPaymentId !== 'string' ||
    typeof providerStatus !== 'string' ||
    typeof eventId !== 'string'
  ) {
    return null;
  }

  const status = toPaymentStatus(providerStatus);
  if (status === null) return null;

  const source = payment['source'];
  const message =
    typeof source === 'object' && source !== null
      ? (source as Record<string, unknown>)['message']
      : undefined;

  return {
    eventId,
    eventType: typeof body['type'] === 'string' ? body['type'] : `payment_${providerStatus}`,
    providerPaymentId,
    status,
    providerStatus,
    failureCode: status === 'failed' ? providerStatus : null,
    failureMessage: typeof message === 'string' ? message.slice(0, 300) : null,
  };
}

/**
 * Translates the provider's vocabulary into ours.
 *
 * An unrecognised word returns null rather than a guess: silently treating an
 * unknown status as `paid` would hand over goods nobody paid for.
 */
function toPaymentStatus(providerStatus: string): PaymentStatus | null {
  switch (providerStatus) {
    case 'initiated':
      return 'pending';
    case 'authorized':
      return 'authorized';
    case 'paid':
    case 'captured':
      return 'paid';
    case 'failed':
    case 'voided':
      return 'failed';
    case 'refunded':
      return 'refunded';
    default:
      return null;
  }
}
