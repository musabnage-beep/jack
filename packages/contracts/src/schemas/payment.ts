import { z } from 'zod';

import { PAYMENT_METHODS, PAYMENT_STATUSES, type PaymentMethod } from '../enums.js';
import { halalasSchema, uuidSchema } from './common.js';
import type { Halalas } from '../money.js';

/* --------------------------------- intents --------------------------------- */

/**
 * Starting a payment for an order that already exists.
 *
 * Deliberately no amount: what is owed is whatever the order says is owed. A
 * client that could name its own figure could pay one riyal for a hundred-riyal
 * basket, so the field simply does not exist.
 */
export const createPaymentIntentSchema = z.object({
  /**
   * Optional override of the order's recorded method - a customer who chose
   * `card` at checkout may pay with Apple Pay when they reach the screen.
   * Cash is rejected: it is not something a provider can be asked to collect.
   */
  method: z.enum(PAYMENT_METHODS).optional(),
  /** Where the provider returns the customer once the 3-D Secure step is done. */
  returnUrl: z.string().url().max(500).optional(),
});
export type CreatePaymentIntentInput = z.infer<typeof createPaymentIntentSchema>;

/**
 * What the client needs to complete a payment.
 *
 * `redirectUrl` is where the customer is sent; `publishableKey` lets a native
 * sheet tokenise a card without the secret key ever leaving the server.
 */
export type PaymentIntentDto = {
  paymentId: string;
  orderId: string;
  method: PaymentMethod;
  amount: Halalas;
  currency: string;
  provider: string;
  status: (typeof PAYMENT_STATUSES)[number];
  redirectUrl: string | null;
  publishableKey: string | null;
};

/* -------------------------------- payments --------------------------------- */

export const paymentSchema = z.object({
  id: uuidSchema,
  orderId: uuidSchema,
  method: z.enum(PAYMENT_METHODS),
  status: z.enum(PAYMENT_STATUSES),
  amount: halalasSchema,
  currency: z.string(),
  provider: z.string(),
  /** Present once the provider has named the attempt. */
  providerPaymentId: z.string().nullable(),
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  authorizedAt: z.string().datetime().nullable(),
  paidAt: z.string().datetime().nullable(),
  failedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type PaymentDto = z.infer<typeof paymentSchema>;

/* --------------------------------- refunds --------------------------------- */

/**
 * A refund is always deliberate: an amount and a stated reason, recorded against
 * the admin who asked for it. There is no "refund everything" shortcut, because
 * the amount is exactly the thing that should have to be typed out.
 */
export const createRefundSchema = z.object({
  amount: halalasSchema.refine((value) => value > 0, 'A refund must be for more than zero'),
  reason: z.string().trim().min(3).max(300),
});
export type CreateRefundInput = z.infer<typeof createRefundSchema>;

export const refundSchema = z.object({
  id: uuidSchema,
  orderId: uuidSchema,
  paymentId: uuidSchema.nullable(),
  amount: halalasSchema,
  reason: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  provider: z.string().nullable(),
  providerRefundId: z.string().nullable(),
  processedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type RefundDto = z.infer<typeof refundSchema>;
