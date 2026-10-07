/** 4/8pt spacing scale, radii, elevation, z-index and breakpoints. */

export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
  '5xl': 48,
  '6xl': 64,
} as const;

export const radius = {
  none: 0,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  pill: 999,
} as const;

export const borderWidth = {
  hairline: 1,
  thick: 2,
} as const;

/** Soft, low-spread shadows. The UI leans on surface + border, not heavy elevation. */
export const shadow = {
  none: 'none',
  xs: '0 1px 2px rgba(23, 19, 34, 0.04)',
  sm: '0 2px 8px rgba(23, 19, 34, 0.06)',
  md: '0 6px 16px rgba(23, 19, 34, 0.08)',
  lg: '0 12px 32px rgba(23, 19, 34, 0.10)',
  focus: '0 0 0 3px rgba(124, 58, 237, 0.35)',
} as const;

export const zIndex = {
  base: 0,
  raised: 10,
  sticky: 20,
  overlay: 40,
  modal: 100,
  toast: 1000,
} as const;

export const breakpoint = {
  mobile: 375,
  tablet: 768,
  laptop: 1024,
  desktop: 1440,
} as const;

/** Minimum interactive target. iOS 44pt / Android 48dp -> take the larger. */
export const MIN_TOUCH_TARGET = 48;
/** Minimum gap between adjacent interactive targets. */
export const MIN_TOUCH_GAP = 8;

export const controlHeight = {
  sm: 36,
  md: 48,
  lg: 56,
} as const;

/** Bottom navigation carries at most 5 destinations. */
export const MAX_BOTTOM_NAV_ITEMS = 5;
