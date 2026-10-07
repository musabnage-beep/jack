import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@jack/contracts';
import { Prisma } from '@prisma/client';

import { AppException } from '../errors/app.exception';
import { PrismaService } from '../prisma/prisma.service';

/**
 * How long a key is honoured. Long enough to cover a customer retrying after a
 * dropped connection, short enough that a key is not reserved forever.
 */
const RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * How long a claim may sit unfinished before another attempt may take it over.
 * A process killed mid-checkout would otherwise leave the key locked until it
 * expired, and the customer unable to retry at all.
 */
const STALE_LOCK_MS = 60_000;

export type IdempotentReplay<T> = { replayed: true; status: number; body: T };
export type IdempotentClaim = { replayed: false; claimId: string };
export type IdempotencyOutcome<T> = IdempotentReplay<T> | IdempotentClaim;

/**
 * Makes an unsafe operation safe to retry.
 *
 * A customer who taps "place order" twice, or whose phone retries a request that
 * actually succeeded, must end up with one order rather than two. The key is
 * claimed before the work starts and the response is stored against it when the
 * work finishes, so a replay returns the original answer instead of doing the
 * work again.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Claims a key, or returns the stored response if this exact request has
   * already been answered.
   */
  async claim<T>(params: {
    key: string;
    userId: string;
    endpoint: string;
    body: unknown;
  }): Promise<IdempotencyOutcome<T>> {
    const requestHash = hashBody(params.body);
    const now = new Date();

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        userId_key_endpoint: {
          userId: params.userId,
          key: params.key,
          endpoint: params.endpoint,
        },
      },
    });

    if (existing !== null && existing.expiresAt > now) {
      // The same key with a different payload is a client bug, and honouring
      // either interpretation would be wrong: replaying hides the second
      // request, proceeding duplicates the first.
      if (existing.requestHash !== requestHash) {
        throw AppException.conflict(
          ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT,
          'This idempotency key was already used for a different request.',
        );
      }

      if (existing.state === 'completed' && existing.responseStatus !== null) {
        return {
          replayed: true,
          status: existing.responseStatus,
          body: existing.responseBody as T,
        };
      }

      if (existing.state === 'in_progress') {
        const lockAge = now.getTime() - existing.lockedAt.getTime();
        if (lockAge < STALE_LOCK_MS) {
          // Retryable: the first attempt may still be about to succeed, so the
          // client should wait rather than start a second order.
          throw AppException.conflict(
            ERROR_CODES.IDEMPOTENT_REQUEST_IN_PROGRESS,
            'This request is already being processed. Please wait a moment before retrying.',
          );
        }
      }

      // Either the previous attempt failed or its lock went stale. Both mean no
      // order exists, so this attempt may take the key over.
      const retaken = await this.prisma.idempotencyKey.update({
        where: { id: existing.id },
        data: {
          state: 'in_progress',
          lockedAt: now,
          responseStatus: null,
          responseBody: Prisma.DbNull,
          expiresAt: new Date(now.getTime() + RETENTION_MS),
        },
        select: { id: true },
      });
      return { replayed: false, claimId: retaken.id };
    }

    try {
      const claim = await this.prisma.idempotencyKey.upsert({
        where: {
          userId_key_endpoint: {
            userId: params.userId,
            key: params.key,
            endpoint: params.endpoint,
          },
        },
        // Reaching here with a row present means it had expired, so it is reused.
        update: {
          requestHash,
          state: 'in_progress',
          lockedAt: now,
          responseStatus: null,
          responseBody: Prisma.DbNull,
          expiresAt: new Date(now.getTime() + RETENTION_MS),
        },
        create: {
          key: params.key,
          userId: params.userId,
          endpoint: params.endpoint,
          requestHash,
          state: 'in_progress',
          lockedAt: now,
          expiresAt: new Date(now.getTime() + RETENTION_MS),
        },
        select: { id: true },
      });
      return { replayed: false, claimId: claim.id };
    } catch (error) {
      // Two simultaneous first attempts: one wins the unique constraint, and the
      // loser must be told to wait rather than allowed to place a second order.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict(
          ERROR_CODES.IDEMPOTENT_REQUEST_IN_PROGRESS,
          'This request is already being processed. Please wait a moment before retrying.',
        );
      }
      throw error;
    }
  }

  /** Stores the response so a later replay of the same key returns it verbatim. */
  async complete(claimId: string, status: number, body: unknown): Promise<void> {
    await this.prisma.idempotencyKey.update({
      where: { id: claimId },
      data: {
        state: 'completed',
        responseStatus: status,
        responseBody: body as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Releases a claim whose work failed, so the customer may genuinely retry.
   * Keeping the key locked after a failure would strand them behind their own
   * unsuccessful attempt.
   */
  async release(claimId: string): Promise<void> {
    await this.prisma.idempotencyKey
      .update({ where: { id: claimId }, data: { state: 'failed' } })
      // A failure while recording a failure must not replace the original error,
      // which is the one that actually explains what went wrong.
      .catch(() => undefined);
  }
}

/**
 * Hashes the request so the same key cannot be reused for different content.
 * Keys are sorted, because two clients serialising the same object in a
 * different field order are making the same request.
 */
export function hashBody(body: unknown): string {
  return createHash('sha256').update(stableStringify(body)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    // An absent field and an explicitly undefined one are the same request.
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);

  return `{${entries.join(',')}}`;
}
