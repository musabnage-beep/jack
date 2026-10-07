import { ForbiddenException, HttpStatus, Logger, NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, type ApiErrorBody } from '@jack/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArgumentsHost } from '@nestjs/common';

import { AllExceptionsFilter } from '../all-exceptions.filter';
import { AppException } from '../app.exception';

const REQUEST_ID = '11111111-2222-3333-4444-555555555555';

function capture(exception: unknown): { status: number; body: ApiErrorBody } {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });

  const host = {
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'x-request-id': REQUEST_ID },
      }),
      getResponse: () => ({ status }),
    }),
  } as unknown as ArgumentsHost;

  new AllExceptionsFilter().catch(exception, host);

  return {
    status: status.mock.calls[0]?.[0] as number,
    body: json.mock.calls[0]?.[0] as ApiErrorBody,
  };
}

describe('AllExceptionsFilter', () => {
  beforeEach(() => {
    // The filter logs 5xx stacks by design; keep the test output readable.
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('renders an AppException with its code, details and items', () => {
    const exception = AppException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, 'Not enough stock', {
      items: [{ productId: 'p1', requested: 5, available: 2 }],
    });

    const { status, body } = capture(exception);

    expect(status).toBe(HttpStatus.CONFLICT);
    expect(body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    expect(body.message).toBe('Not enough stock');
    expect(body.items).toEqual([{ productId: 'p1', requested: 5, available: 2 }]);
    expect(body.requestId).toBe(REQUEST_ID);
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });

  it('carries validation details keyed by field', () => {
    const { status, body } = capture(AppException.validation({ 'items.0.quantity': ['required'] }));

    expect(status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(body.details).toEqual({ 'items.0.quantity': ['required'] });
  });

  it('omits details and items when there are none', () => {
    const { body } = capture(AppException.notFound('Order'));

    expect(body).not.toHaveProperty('details');
    expect(body).not.toHaveProperty('items');
  });

  it('maps framework HttpExceptions onto stable codes', () => {
    expect(capture(new NotFoundException()).body.code).toBe(ERROR_CODES.NOT_FOUND);
    expect(capture(new ForbiddenException()).body.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('maps a throttler rejection to RATE_LIMIT_EXCEEDED', () => {
    const { status, body } = capture(new ThrottlerException());

    expect(status).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
  });

  it('maps a Prisma unique violation to a 409', () => {
    const { status, body } = capture(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '6.19.3',
      }),
    );

    expect(status).toBe(HttpStatus.CONFLICT);
    expect(body.code).toBe(ERROR_CODES.CONCURRENT_MODIFICATION);
  });

  it('maps a Prisma missing record to a 404', () => {
    const { status } = capture(
      new Prisma.PrismaClientKnownRequestError('missing', {
        code: 'P2025',
        clientVersion: '6.19.3',
      }),
    );

    expect(status).toBe(HttpStatus.NOT_FOUND);
  });

  it('never leaks internals from an unexpected error', () => {
    const { status, body } = capture(new Error('connection string postgres://user:hunter2@db'));

    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(body.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(body.message).not.toContain('hunter2');
  });

  it('falls back to "unknown" when no request id was attached', () => {
    const json = vi.fn();
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', url: '/api/v1/health', headers: {} }),
        getResponse: () => ({ status: vi.fn().mockReturnValue({ json }) }),
      }),
    } as unknown as ArgumentsHost;

    new AllExceptionsFilter().catch(AppException.notFound('Branch'), host);

    expect((json.mock.calls[0]?.[0] as ApiErrorBody).requestId).toBe('unknown');
  });
});
