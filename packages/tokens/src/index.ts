export * from './colors.js';
export * from './typography.js';
export * from './layout.js';
export * from './motion.js';
export * from './contrast.js';

export const brand = {
  name: 'Jack Market',
  nameAr: 'جاك ماركت',
  defaultLocale: 'ar',
  supportedLocales: ['ar', 'en'] as const,
  currency: 'SAR',
  /** Money is stored and transported as integer halalas. 1 SAR = 100 halalas. */
  currencyMinorUnits: 100,
} as const;
