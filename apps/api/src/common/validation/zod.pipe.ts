import type { PipeTransform } from '@nestjs/common';
import { ZodError, type ZodTypeAny, type z } from 'zod';

import { AppException } from '../errors/app.exception';

/**
 * Validates a request payload against a shared `@jack/contracts` schema.
 *
 * Validation lives in the contracts package so the mobile app, the dashboards
 * and the API all enforce the exact same rules, and the API enforces them again
 * server-side regardless of what the client did.
 */
export class ZodValidationPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    try {
      return this.schema.parse(value) as z.infer<T>;
    } catch (error) {
      if (error instanceof ZodError) {
        throw AppException.validation(flattenIssues(error));
      }
      throw error;
    }
  }
}

/** Groups Zod issues by dotted field path so forms can render inline errors. */
export function flattenIssues(error: ZodError): Record<string, string[]> {
  const details: Record<string, string[]> = {};

  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    (details[path] ??= []).push(issue.message);
  }

  return details;
}

/** Convenience factory so controllers read `@Body(zodBody(checkoutSchema))`. */
export function zodBody<T extends ZodTypeAny>(schema: T): ZodValidationPipe<T> {
  return new ZodValidationPipe(schema);
}

/**
 * Same pipe for the query string. Query values are always strings, so these
 * schemas rely on `z.coerce` to reach numbers and booleans.
 */
export function zodQuery<T extends ZodTypeAny>(schema: T): ZodValidationPipe<T> {
  return new ZodValidationPipe(schema);
}
