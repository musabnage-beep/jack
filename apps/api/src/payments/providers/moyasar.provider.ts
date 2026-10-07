import { timingSafeEqual } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ERROR_CODES } from '@jack/contracts';

import { AppConfig } from '../../config/config.module';
import { AppException } from '../../common/errors/app.exception';
import { parseMoyasarShapedEvent } from './mock.provider';
import type {
  CreatePaymentRequest,
  CreatedPayment,
  PaymentProvider,
  ProviderEvent,
  ProviderRefund,
  RefundRequest,
} from './payment-provider';

/** Moyasar quotes SAR in halalas, which is the unit this system already uses. */
@Injectable()
export class MoyasarPaymentProvider implements PaymentProvider {
  readonly name = 'moyasar';
  private readonly logger = new Logger(MoyasarPaymentProvider.name);

  constructor(private readonly config: AppConfig) {}

  publishableKey(): string | null {
    return this.config.get('MOYASAR_PUBLISHABLE_KEY') ?? null;
  }

  async createPayment(request: CreatePaymentRequest): Promise<CreatedPayment> {
    const body = await this.call<MoyasarPayment>('POST', '/payments', {
      amount: request.amount,
      currency: request.currency,
      description: request.description,
      callback_url: request.returnUrl,
      // Echoed back on every webhook, so an event can be tied to our own row
      // even if the provider id were somehow lost.
      metadata: { paymentId: request.paymentId, orderNumber: request.orderNumber },
      source: { type: sourceTypeFor(request.method) },
    });

    return {
      providerPaymentId: body.id,
      providerStatus: body.status,
      redirectUrl: body.source?.transaction_url ?? null,
    };
  }

  /**
   * Moyasar identifies itself with a shared secret carried in the webhook body
   * rather than a signature header, so that token is what must match.
   *
   * The comparison is constant-time: a byte-by-byte early exit would leak the
   * token to anyone patient enough to measure the difference.
   */
  verifySignature(rawBody: string, _signature: string | undefined): boolean {
    const secret = this.config.get('MOYASAR_WEBHOOK_SECRET');
    if (secret === undefined) return false;

    let token: unknown;
    try {
      token = (JSON.parse(rawBody) as Record<string, unknown>)['secret_token'];
    } catch {
      return false;
    }
    if (typeof token !== 'string') return false;

    const provided = Buffer.from(token, 'utf8');
    const wanted = Buffer.from(secret, 'utf8');
    return provided.length === wanted.length && timingSafeEqual(provided, wanted);
  }

  parseEvent(payload: unknown): ProviderEvent | null {
    return parseMoyasarShapedEvent(payload);
  }

  async refund(request: RefundRequest): Promise<ProviderRefund> {
    const body = await this.call<MoyasarPayment>(
      'POST',
      `/payments/${request.providerPaymentId}/refund`,
      { amount: request.amount },
    );

    return {
      providerRefundId: body.id,
      status: body.status === 'refunded' ? 'refunded' : 'pending',
    };
  }

  /**
   * One place where this application talks to Moyasar.
   *
   * A provider that is down, slow or shouting must never surface as an opaque
   * 500 in the middle of a checkout, so every failure leaves here as
   * UPSTREAM_UNAVAILABLE with the detail written to the log instead.
   */
  private async call<T>(method: string, path: string, body: unknown): Promise<T> {
    const secret = this.config.get('MOYASAR_SECRET_KEY');
    if (secret === undefined) {
      throw AppException.badRequest(
        ERROR_CODES.PAYMENT_METHOD_UNAVAILABLE,
        'Online payment is not configured.',
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, 15_000);

    try {
      const response = await fetch(`${this.config.get('MOYASAR_API_URL')}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          // Moyasar authenticates with the secret key as the basic-auth user.
          authorization: `Basic ${Buffer.from(`${secret}:`).toString('base64')}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        this.logger.error(`Moyasar ${method} ${path} -> ${String(response.status)}: ${text}`);
        throw AppException.badRequest(
          ERROR_CODES.PAYMENT_FAILED,
          'The payment provider rejected this request.',
        );
      }

      return JSON.parse(text) as T;
    } catch (error) {
      if (error instanceof AppException) throw error;
      this.logger.error(`Moyasar ${method} ${path} failed`, error);
      throw AppException.badRequest(
        ERROR_CODES.UPSTREAM_UNAVAILABLE,
        'The payment provider is unavailable. Please try again in a moment.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

type MoyasarPayment = {
  id: string;
  status: string;
  source?: { transaction_url?: string };
};

/** mada and the international schemes both settle over Moyasar's card rail. */
function sourceTypeFor(method: CreatePaymentRequest['method']): string {
  switch (method) {
    case 'apple_pay':
      return 'applepay';
    case 'stc_pay':
      return 'stcpay';
    // mada and the international schemes share the card rail. `cod` never
    // reaches here: requiresPaymentIntent turns cash away long before this.
    case 'card':
    case 'wallet':
    case 'cod':
      return 'creditcard';
  }
}
