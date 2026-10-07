/**
 * Type scale. 16px base, line-height 1.5-1.75, no body text below 12px.
 * Arabic and English are both first-class: the Arabic stack leads on `fontFamilyAr`
 * and every size is shared so RTL/LTR layouts stay vertically aligned.
 */

export const fontFamily = {
  /** Latin UI font. */
  sans: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
  /** Arabic UI font. IBM Plex Sans Arabic pairs metrically with Inter. */
  arabic: "'IBM Plex Sans Arabic', 'Noto Sans Arabic', 'Segoe UI', system-ui, sans-serif",
  /** Tabular numerals for prices, order numbers and report columns. */
  numeric: "'Inter', system-ui, sans-serif",
} as const;

export const fontSize = {
  xs: 12,
  sm: 14,
  base: 16,
  md: 18,
  lg: 20,
  xl: 24,
  '2xl': 28,
  '3xl': 32,
  '4xl': 40,
} as const;

export const lineHeight = {
  tight: 1.25,
  snug: 1.4,
  normal: 1.5,
  relaxed: 1.65,
  loose: 1.75,
} as const;

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
} as const;

export const letterSpacing = {
  tight: -0.4,
  normal: 0,
  wide: 0.4,
} as const;

export type TextStyle = {
  size: number;
  lineHeight: number;
  weight: number;
  letterSpacing: number;
};

export const textStyles = {
  displayLg: {
    size: fontSize['4xl'],
    lineHeight: lineHeight.tight,
    weight: fontWeight.bold,
    letterSpacing: letterSpacing.tight,
  },
  displaySm: {
    size: fontSize['3xl'],
    lineHeight: lineHeight.tight,
    weight: fontWeight.bold,
    letterSpacing: letterSpacing.tight,
  },
  headingLg: {
    size: fontSize['2xl'],
    lineHeight: lineHeight.snug,
    weight: fontWeight.bold,
    letterSpacing: letterSpacing.normal,
  },
  headingMd: {
    size: fontSize.xl,
    lineHeight: lineHeight.snug,
    weight: fontWeight.semibold,
    letterSpacing: letterSpacing.normal,
  },
  headingSm: {
    size: fontSize.lg,
    lineHeight: lineHeight.snug,
    weight: fontWeight.semibold,
    letterSpacing: letterSpacing.normal,
  },
  titleMd: {
    size: fontSize.md,
    lineHeight: lineHeight.normal,
    weight: fontWeight.semibold,
    letterSpacing: letterSpacing.normal,
  },
  bodyLg: {
    size: fontSize.md,
    lineHeight: lineHeight.relaxed,
    weight: fontWeight.regular,
    letterSpacing: letterSpacing.normal,
  },
  bodyMd: {
    size: fontSize.base,
    lineHeight: lineHeight.normal,
    weight: fontWeight.regular,
    letterSpacing: letterSpacing.normal,
  },
  bodySm: {
    size: fontSize.sm,
    lineHeight: lineHeight.normal,
    weight: fontWeight.regular,
    letterSpacing: letterSpacing.normal,
  },
  label: {
    size: fontSize.sm,
    lineHeight: lineHeight.snug,
    weight: fontWeight.medium,
    letterSpacing: letterSpacing.normal,
  },
  caption: {
    size: fontSize.xs,
    lineHeight: lineHeight.snug,
    weight: fontWeight.medium,
    letterSpacing: letterSpacing.wide,
  },
  button: {
    size: fontSize.base,
    lineHeight: lineHeight.tight,
    weight: fontWeight.semibold,
    letterSpacing: letterSpacing.normal,
  },
  price: {
    size: fontSize.md,
    lineHeight: lineHeight.tight,
    weight: fontWeight.bold,
    letterSpacing: letterSpacing.normal,
  },
} as const satisfies Record<string, TextStyle>;

export type TextStyleKey = keyof typeof textStyles;

/** Smallest size permitted for body copy. Enforced by the token test suite. */
export const MIN_BODY_FONT_SIZE = 12;
