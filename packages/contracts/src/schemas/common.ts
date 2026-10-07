import { z } from 'zod';

import { LOCALES } from '../enums.js';

/** Saudi mobile numbers in E.164: +9665XXXXXXXX. Accepts 05XXXXXXXX and normalises. */
export const saudiPhoneSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s-()]/g, ''))
  .refine(
    (value) => /^(\+9665\d{8}|009665\d{8}|05\d{8}|5\d{8})$/.test(value),
    'Enter a valid Saudi mobile number',
  )
  .transform((value) => {
    const digits = value.replace(/^\+|^00/, '');
    const withoutCountry = digits.startsWith('966') ? digits.slice(3) : digits;
    const national = withoutCountry.startsWith('0') ? withoutCountry.slice(1) : withoutCountry;
    return `+966${national}`;
  });

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address');

/**
 * Staff password policy. Length carries most of the strength; the character-class
 * requirement blocks the obvious "password1" family without pushing users to
 * unmemorable strings.
 */
export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((v) => /[a-z]/.test(v), 'Password must contain a lowercase letter')
  .refine((v) => /[A-Z]/.test(v), 'Password must contain an uppercase letter')
  .refine((v) => /\d/.test(v), 'Password must contain a digit');

export const uuidSchema = z.string().uuid('Invalid identifier');

export const localeSchema = z.enum(LOCALES);

/** Non-negative integer halalas. Rejects floats outright. */
export const halalasSchema = z
  .number()
  .int('Amount must be an integer number of halalas')
  .nonnegative('Amount must not be negative')
  .max(Number.MAX_SAFE_INTEGER);

export const positiveIntSchema = z.number().int().positive();

/** Every list endpoint uses the same cursor-free page/limit contract. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc');

export type Paginated<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
};

/** Bilingual free text. Arabic is mandatory; English is optional at launch. */
export const localizedTextSchema = z.object({
  ar: z.string().trim().min(1, 'Arabic text is required'),
  en: z.string().trim().min(1).nullable().optional(),
});
export type LocalizedText = z.infer<typeof localizedTextSchema>;

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type Coordinates = z.infer<typeof coordinatesSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(16, 'Idempotency-Key must be at least 16 characters')
  .max(128);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug may contain lowercase letters, digits and hyphens');
