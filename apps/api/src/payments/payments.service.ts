import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ERROR_CODES,
  canStartPayment,
  classifyPaymentUpdate,
  evaluateRefund,
  orderPaymentStatusAfterAttempt,
  type CreatePaymentIntentInput,
  type CreateRefundInput,
  type PaymentDto,
  type PaymentIntentDto,
  type PaymentMethod,
  type PaymentStatus,
  type RefundDto,
} from '@jack/contracts';
import { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './providers/payment-provider';
import { timestampsFor, toPaymentDto, toRefundDto } from './payments.mapper';

/** A webhook is always answered, so the provider stops retrying. */
export type WebhookOutcome = {
  received: true;
  applied: boolean;
  reason: 'applied' | 'duplicate' | 'out_of_order' | 'unknown_payment' | 'unreadable';
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /* -------------------------------- intents -------------------------------- */

  /**
   * Prepares a charge for an order that already exists.
   *
   * The amount is read from the order, never from the request. A client that
   * could name its own figure could pay one riyal for a hundred-riyal basket.
   */
  async createIntent(
    userId: string,
    orderId: string,
    input: CreatePaymentIntentInput,
  ): Promise<PaymentIntentDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId: userId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        total: true,
      },
    });
    if (order === null) throw AppException.notFound('Order');

    const method: PaymentMethod = input.method ?? order.paymentMethod;
    const verdict = canStartPayment({
      method,
      orderStatus: order.status,
      paymentStatus: order.paymentStatus,
    });
    if (!verdict.allowed) {
      // A cash order is a bad request; an order already settled is a conflict
      // with the state of the world rather than with the request itself.
      throw verdict.code === ERROR_CODES.PAYMENT_METHOD_UNAVAILABLE
        ? AppException.badRequest(verdict.code, verdict.message)
        : AppException.conflict(verdict.code, verdict.message);
    }

    const payment = await this.prisma.payment.create({
      data: {
        orderId: order.id,
        method,
        status: 'pending',
        amount: order.total,
        provider: this.provider.name,
      },
    });

    let created;
    try {
      created = await this.provider.createPayment({
        paymentId: payment.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: order.total,
        currency: payment.currency,
        method,
        description: `Jack Market order ${order.orderNumber}`,
        returnUrl: input.returnUrl ?? null,
      });
    } catch (error) {
      // The provider never took this on, so the row must not be left looking
      // like an attempt that might still succeed.
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'failed',
          failedAt: new Date(),
          failureCode: 'provider_unavailable',
          failureMessage: 'The payment could not be started.',
        },
      });
      throw error;
    }

    const stored = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: created.providerPaymentId,
        providerStatus: created.providerStatus,
      },
    });

    return {
      paymentId: stored.id,
      orderId: order.id,
      method,
      amount: stored.amount,
      currency: stored.currency,
      provider: stored.provider,
      status: stored.status,
      redirectUrl: created.redirectUrl,
      publishableKey: this.provider.publishableKey(),
    };
  }

  /** The attempts made against one of the caller's own orders. */
  async listForOrder(userId: string, orderId: string): Promise<PaymentDto[]> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId: userId },
      select: { id: true },
    });
    if (order === null) throw AppException.notFound('Order');

    const payments = await this.prisma.payment.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'asc' },
    });
    return payments.map(toPaymentDto);
  }

  /* -------------------------------- webhooks ------------------------------- */

  /**
   * The only place a payment is allowed to become settled.
   *
   * Three things have to be true before anything changes: the message is really
   * from the provider, it is one we have not already acted on, and it moves the
   * payment forwards rather than backwards. Anything else is acknowledged and
   * ignored - a provider that retries until it gets a 200 must get one, or it
   * will keep redelivering an event we have deliberately declined to apply.
   */
  async handleWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    if (!this.provider.verifySignature(rawBody, signature)) {
      // Not recorded: an unauthenticated caller must not be able to write rows.
      throw AppException.unauthorized(
        ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
        'The webhook signature could not be verified.',
      );
    }

    let parsed: Prisma.InputJsonObject | null = null;
    try {
      parsed = JSON.parse(rawBody) as Prisma.InputJsonObject;
    } catch {
      parsed = null;
    }

    const event = parsed === null ? null : this.provider.parseEvent(parsed);
    if (parsed === null || event === null) {
      // Signed but unreadable: our parser is behind the provider, which is worth
      // knowing about but is not worth an endless redelivery loop.
      this.logger.warn('Received a signed webhook that could not be read');
      return { received: true, applied: false, reason: 'unreadable' };
    }

    // Pinned to a const: the transaction below closes over it, and a narrowed
    // `let` is widened again inside a closure.
    const payload: Prisma.InputJsonObject = parsed;

    const payment = await this.prisma.payment.findUnique({
      where: { providerPaymentId: event.providerPaymentId },
    });

    // Recording first is what makes a replay detectable at all: the unique
    // constraint on (provider, event id) is the deduplication.
    try {
      await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: this.provider.name,
          providerEventId: event.eventId,
          eventType: event.eventType,
          paymentId: payment?.id ?? null,
          signatureValid: true,
          payload,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { received: true, applied: false, reason: 'duplicate' };
      }
      throw error;
    }

    if (payment === null) {
      // Most often a webhook for another environment sharing the same account.
      await this.markProcessed(event.eventId, 'No payment matches this provider id');
      return { received: true, applied: false, reason: 'unknown_payment' };
    }

    const classification = classifyPaymentUpdate(payment.status, event.status);
    if (!classification.apply) {
      await this.markProcessed(event.eventId, `Ignored: ${classification.reason}`);
      return { received: true, applied: false, reason: classification.reason };
    }

    const at = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: event.status,
          providerStatus: event.providerStatus,
          failureCode: event.failureCode,
          failureMessage: event.failureMessage,
          // An object: parseEvent only returns an event when it was given one.
          rawPayload: payload,
          ...timestampsFor(event.status, at),
        },
      });

      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: orderPaymentStatusAfterAttempt(event.status) },
      });

      await tx.paymentWebhookEvent.updateMany({
        where: { provider: this.provider.name, providerEventId: event.eventId },
        data: { processedAt: at },
      });
    });

    return { received: true, applied: true, reason: 'applied' };
  }

  /* -------------------------------- refunds -------------------------------- */

  /**
   * Gives money back.
   *
   * The payment row is locked and the refunds re-summed inside the transaction,
   * because two concurrent partial refunds could each look affordable on their
   * own while together exceeding what was collected. The refund is recorded
   * before the provider is called, so a refund that is in flight still counts
   * against the balance.
   */
  async refund(adminId: string, orderId: string, input: CreateRefundInput): Promise<RefundDto> {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { orderId, status: { in: ['paid', 'partially_refunded'] } },
        orderBy: { createdAt: 'desc' },
      });
      if (payment === null) {
        const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true } });
        if (order === null) throw AppException.notFound('Order');
        throw AppException.conflict(
          ERROR_CODES.REFUND_NOT_ALLOWED,
          'Nothing has been collected for this order, so there is nothing to refund.',
        );
      }

      // Serialises concurrent refunds against this payment; the sum below is
      // only trustworthy once no one else can add to it.
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${payment.id}::uuid FOR UPDATE`;

      const alreadyRefunded = await sumRefunds(tx, payment.id);
      const verdict = evaluateRefund({
        paymentStatus: payment.status,
        paidAmount: payment.amount,
        alreadyRefunded,
        requested: input.amount,
      });
      if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);

      const refund = await tx.refund.create({
        data: {
          orderId,
          paymentId: payment.id,
          amount: input.amount,
          reason: input.reason,
          status: 'pending',
          provider: payment.provider,
          requestedById: adminId,
        },
      });

      await tx.payment.update({
        where: { id: payment.id },
        data: { status: verdict.resultingStatus },
      });
      await tx.order.update({
        where: { id: orderId },
        data: { paymentStatus: verdict.resultingStatus },
      });

      return { refund, providerPaymentId: payment.providerPaymentId, paymentId: payment.id };
    });

    try {
      const result = await this.provider.refund({
        providerPaymentId: prepared.providerPaymentId ?? '',
        amount: input.amount,
        reason: input.reason,
      });

      const settled = await this.prisma.refund.update({
        where: { id: prepared.refund.id },
        data: {
          status: result.status,
          providerRefundId: result.providerRefundId,
          processedAt: result.status === 'refunded' ? new Date() : null,
        },
      });
      return toRefundDto(settled);
    } catch (error) {
      // The provider would not take it, so this refund must stop counting
      // against the balance and the payment must go back to what it was.
      const failed = await this.prisma.refund.update({
        where: { id: prepared.refund.id },
        data: { status: 'failed' },
      });
      await this.recomputePaymentStatus(prepared.paymentId, orderId);
      this.logger.error(`Refund ${failed.id} was rejected by the provider`, error);
      throw error;
    }
  }

  /** The refunds recorded against an order, newest first. */
  async listRefunds(orderId: string): Promise<RefundDto[]> {
    const refunds = await this.prisma.refund.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });
    return refunds.map(toRefundDto);
  }

  /* -------------------------------- internals ------------------------------ */

  private async markProcessed(providerEventId: string, note: string): Promise<void> {
    await this.prisma.paymentWebhookEvent.updateMany({
      where: { provider: this.provider.name, providerEventId },
      data: { processedAt: new Date(), processingError: note.slice(0, 500) },
    });
  }

  /**
   * Restates a payment from the refunds that actually stand.
   *
   * Used after a refund is rejected: the optimistic status written before the
   * provider was called has to be undone, and re-deriving it from the ledger is
   * safer than remembering what it used to be.
   */
  private async recomputePaymentStatus(paymentId: string, orderId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (payment === null) return;

    const refunded = await sumRefunds(this.prisma, paymentId);
    const status: PaymentStatus =
      refunded === 0 ? 'paid' : refunded >= payment.amount ? 'refunded' : 'partially_refunded';

    await this.prisma.payment.update({ where: { id: paymentId }, data: { status } });
    await this.prisma.order.update({ where: { id: orderId }, data: { paymentStatus: status } });
  }
}

/**
 * What has been given back, or is on its way back.
 *
 * A pending refund counts: the money is committed even though the provider has
 * not confirmed it, and ignoring it would let a second refund be approved
 * against the same balance.
 */
async function sumRefunds(
  client: Pick<PrismaService, 'refund'> | Prisma.TransactionClient,
  paymentId: string,
): Promise<number> {
  const total = await client.refund.aggregate({
    where: { paymentId, status: { not: 'failed' } },
    _sum: { amount: true },
  });
  return total._sum.amount ?? 0;
}
