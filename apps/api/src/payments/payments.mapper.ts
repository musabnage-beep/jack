import type { PaymentDto, RefundDto } from '@jack/contracts';
import type { Payment, Refund } from '@prisma/client';

/**
 * What a client is allowed to see of a payment.
 *
 * The raw provider payload is deliberately absent. It is kept for dispute
 * resolution and can contain card metadata, so it stays server-side.
 */
export function toPaymentDto(row: Payment): PaymentDto {
  return {
    id: row.id,
    orderId: row.orderId,
    method: row.method,
    status: row.status,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    providerPaymentId: row.providerPaymentId,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    authorizedAt: row.authorizedAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    failedAt: row.failedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toRefundDto(row: Refund): RefundDto {
  return {
    id: row.id,
    orderId: row.orderId,
    paymentId: row.paymentId,
    amount: row.amount,
    reason: row.reason,
    status: row.status,
    provider: row.provider,
    providerRefundId: row.providerRefundId,
    processedAt: row.processedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The timestamp a status change should stamp, if any.
 *
 * Each is written once, when the payment first reaches that state, so the record
 * says when the money actually moved rather than when a webhook was last seen.
 */
export type PaymentTimestamps = { authorizedAt?: Date; paidAt?: Date; failedAt?: Date };

export function timestampsFor(status: Payment['status'], at: Date): PaymentTimestamps {
  switch (status) {
    case 'authorized':
      return { authorizedAt: at };
    case 'paid':
      return { paidAt: at };
    case 'failed':
      return { failedAt: at };
    // A refund has its own row and its own timestamp, and `pending` is where a
    // payment starts rather than somewhere it arrives.
    case 'pending':
    case 'refunded':
    case 'partially_refunded':
      return {};
  }
}
