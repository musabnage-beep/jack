import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, type ApiErrorBody, type ErrorCode } from '@jack/contracts';
import type { Request, Response } from 'express';

import { AppException } from './app.exception';

type Normalised = {
  status: HttpStatus;
  code: ErrorCode;
  message: string;
  details?: Record<string, string[]>;
  items?: ApiErrorBody['items'];
};

/** Fallback mapping for framework-thrown HttpExceptions that carry no error code. */
const STATUS_TO_CODE = new Map<HttpStatus, ErrorCode>([
  [HttpStatus.UNAUTHORIZED, ERROR_CODES.TOKEN_INVALID],
  [HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN],
  [HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND],
  [HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION_FAILED],
  [HttpStatus.UNPROCESSABLE_ENTITY, ERROR_CODES.VALIDATION_FAILED],
  [HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMIT_EXCEEDED],
  [HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE],
]);

/**
 * Renders every failure as the single `ApiErrorBody` envelope.
 *
 * Unexpected errors are logged with their stack but reported to the client as a
 * generic INTERNAL_ERROR, so internals never leak into a response body.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = (request.headers['x-request-id'] as string | undefined) ?? 'unknown';

    const normalised = this.normalise(exception);

    if (normalised.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.url} -> ${normalised.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ApiErrorBody = {
      statusCode: normalised.status,
      code: normalised.code,
      message: normalised.message,
      requestId,
      timestamp: new Date().toISOString(),
      ...(normalised.details ? { details: normalised.details } : {}),
      ...(normalised.items ? { items: normalised.items } : {}),
    };

    response.status(normalised.status).json(body);
  }

  private normalise(exception: unknown): Normalised {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: this.messageOf(exception),
        ...(exception.details ? { details: exception.details } : {}),
        ...(exception.items ? { items: exception.items } : {}),
      };
    }

    if (exception instanceof ThrottlerException) {
      return {
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: 'Too many requests. Please slow down and try again shortly.',
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        status,
        code: this.codeForStatus(status),
        message: this.messageOf(exception),
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.normalisePrisma(exception);
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'An unexpected error occurred. Please try again.',
    };
  }

  private normalisePrisma(error: Prisma.PrismaClientKnownRequestError): Normalised {
    switch (error.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          code: ERROR_CODES.CONCURRENT_MODIFICATION,
          message: 'That value is already taken.',
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          code: ERROR_CODES.NOT_FOUND,
          message: 'The requested record was not found.',
        };
      case 'P2034':
        return {
          status: HttpStatus.CONFLICT,
          code: ERROR_CODES.CONCURRENT_MODIFICATION,
          message: 'The record changed while you were editing it. Please retry.',
        };
      default:
        this.logger.error(`Unmapped Prisma error ${error.code}`, error.stack);
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: 'An unexpected database error occurred.',
        };
    }
  }

  private codeForStatus(status: HttpStatus): ErrorCode {
    return STATUS_TO_CODE.get(status) ?? ERROR_CODES.INTERNAL_ERROR;
  }

  private messageOf(exception: HttpException): string {
    const payload = exception.getResponse();
    if (typeof payload === 'string') return payload;

    if (typeof payload === 'object' && payload !== null && 'message' in payload) {
      const { message } = payload;
      if (typeof message === 'string') return message;
      if (Array.isArray(message)) return message.join('; ');
    }

    return exception.message;
  }
}
