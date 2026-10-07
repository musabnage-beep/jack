import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type ApiErrorBody, type ErrorCode } from '@jack/contracts';

type AppExceptionOptions = {
  details?: Record<string, string[]>;
  items?: ApiErrorBody['items'];
};

/**
 * The only exception type the application should throw deliberately.
 *
 * It carries a stable `ErrorCode` so clients branch on machine-readable values,
 * never on HTTP status alone or on English message text.
 */
export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details?: Record<string, string[]>;
  readonly items?: ApiErrorBody['items'];

  constructor(
    code: ErrorCode,
    status: HttpStatus,
    message: string,
    options: AppExceptionOptions = {},
  ) {
    super({ code, message }, status);
    this.code = code;
    this.details = options.details;
    this.items = options.items;
  }

  static notFound(resource: string): AppException {
    return new AppException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, `${resource} not found`);
  }

  /**
   * `code` is overridable because not every 403 is the same refusal. Most are
   * "you are the wrong sort of person for this", which the generic `FORBIDDEN`
   * describes well enough. A driver whose courier record has been retired is a
   * different story the client can act on - it is not a sign-in problem and
   * trying again will not help - so it carries its own code.
   */
  static forbidden(
    message = 'You do not have access to this resource',
    code: ErrorCode = ERROR_CODES.FORBIDDEN,
  ): AppException {
    return new AppException(code, HttpStatus.FORBIDDEN, message);
  }

  static validation(details: Record<string, string[]>): AppException {
    return new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Request validation failed',
      { details },
    );
  }

  static conflict(code: ErrorCode, message: string, options?: AppExceptionOptions): AppException {
    return new AppException(code, HttpStatus.CONFLICT, message, options);
  }

  static badRequest(code: ErrorCode, message: string, options?: AppExceptionOptions): AppException {
    return new AppException(code, HttpStatus.BAD_REQUEST, message, options);
  }

  static unauthorized(code: ErrorCode, message: string): AppException {
    return new AppException(code, HttpStatus.UNAUTHORIZED, message);
  }
}
