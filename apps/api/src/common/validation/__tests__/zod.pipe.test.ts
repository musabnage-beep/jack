import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES } from '@jack/contracts';

import { AppException } from '../../errors/app.exception';
import { ZodValidationPipe } from '../zod.pipe';

const schema = z.object({
  quantity: z.number().int().positive(),
  address: z.object({ city: z.string().min(1) }),
});

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(schema);

  it('returns the parsed value on success', () => {
    expect(pipe.transform({ quantity: 2, address: { city: 'Abha' } })).toEqual({
      quantity: 2,
      address: { city: 'Abha' },
    });
  });

  it('strips unknown keys so clients cannot inject extra fields', () => {
    const value = pipe.transform({
      quantity: 1,
      address: { city: 'Jazan' },
      role: 'admin',
    }) as Record<string, unknown>;

    expect(value).not.toHaveProperty('role');
  });

  it('throws a VALIDATION_FAILED AppException', () => {
    expect(() => pipe.transform({ quantity: 0, address: { city: '' } })).toThrow(AppException);

    try {
      pipe.transform({ quantity: 0, address: { city: '' } });
      expect.unreachable('expected the pipe to throw');
    } catch (error) {
      const exception = error as AppException;
      expect(exception.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(exception.getStatus()).toBe(422);
    }
  });

  it('keys field errors by dotted path so forms can render them inline', () => {
    try {
      pipe.transform({ quantity: -1, address: { city: '' } });
      expect.unreachable('expected the pipe to throw');
    } catch (error) {
      const { details } = error as AppException;
      expect(Object.keys(details ?? {})).toEqual(['quantity', 'address.city']);
    }
  });

  it('collects every issue for one field rather than only the first', () => {
    const strict = new ZodValidationPipe(
      z.object({
        code: z
          .string()
          .min(4, 'too short')
          .regex(/^[A-Z]+$/, 'must be uppercase'),
      }),
    );

    try {
      strict.transform({ code: 'ab' });
      expect.unreachable('expected the pipe to throw');
    } catch (error) {
      expect((error as AppException).details?.['code']).toEqual(['too short', 'must be uppercase']);
    }
  });

  it('reports a whole-payload failure under "_"', () => {
    const arrayPipe = new ZodValidationPipe(z.array(z.string()));

    try {
      arrayPipe.transform('not-an-array');
      expect.unreachable('expected the pipe to throw');
    } catch (error) {
      expect((error as AppException).details).toHaveProperty('_');
    }
  });
});
