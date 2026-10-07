/**
 * Jack Market colour tokens.
 *
 * Two layers only:
 *  - `palette`  = raw brand values. Never referenced directly from a component.
 *  - `semantic` = role-named values. This is what components consume.
 *
 * Contrast rules enforced by `src/__tests__/contrast.test.ts`:
 *  - body text on its background must be >= 4.5:1
 *  - large text / UI borders must be >= 3:1
 *  - `lavender` (#A78BFA) fails 4.5:1 on white, so it is decorative / large-text only
 *    and is never assigned to a body-text role.
 */

export const palette = {
  white: '#FFFFFF',
  softBackground: '#F8F6FC',
  primaryPurple: '#6D28D9',
  secondaryPurple: '#7C3AED',
  lavender: '#A78BFA',
  lightLavender: '#EDE9FE',
  darkText: '#171322',
  secondaryText: '#6B6575',
  success: '#16A34A',
  warning: '#F59E0B',
  error: '#DC2626',

  // Neutral ramp derived for borders, dividers, skeletons and disabled states.
  neutral50: '#FAFAFB',
  neutral100: '#F2F1F5',
  neutral200: '#E4E2E9',
  neutral300: '#CFCCD6',
  neutral400: '#A8A3B2',
  neutral500: '#807A8C',
  neutral600: '#5C5768',
  neutral700: '#413D4B',
  neutral800: '#2A2733',
  neutral900: '#171322',

  // Tonal support for the status/feedback roles (surfaces, not text).
  successSurface: '#E8F6EC',
  warningSurface: '#FEF3E2',
  errorSurface: '#FDECEC',
  infoSurface: '#EDE9FE',

  // Darker variants used when a status colour must carry text on its own surface.
  successStrong: '#12803B',
  warningStrong: '#8A5200',
  errorStrong: '#B91C1C',
} as const;

export type PaletteKey = keyof typeof palette;

/**
 * Light theme. This is the product default per the brand direction:
 * light, clean, minimal; purple is an accent and primary-action colour,
 * never a full-screen fill outside the splash.
 */
export const lightSemanticColors = {
  background: palette.white,
  backgroundSoft: palette.softBackground,
  surface: palette.white,
  surfaceMuted: palette.neutral50,
  surfaceRaised: palette.white,

  primary: palette.primaryPurple,
  primaryHover: '#5B21B6',
  primaryPressed: '#4C1D95',
  primaryDisabled: palette.neutral200,
  onPrimary: palette.white,
  primarySurface: palette.lightLavender,
  onPrimarySurface: '#4C1D95',

  secondary: palette.secondaryPurple,
  onSecondary: palette.white,

  accent: palette.lavender,

  textPrimary: palette.darkText,
  textSecondary: palette.secondaryText,
  textTertiary: palette.neutral500,
  textDisabled: palette.neutral400,
  textOnDark: palette.white,
  textLink: palette.primaryPurple,

  /** Decorative hairline between rows and cards. */
  border: palette.neutral200,
  /** Perceivable boundary: input outlines, selected chips, toggle tracks. Must clear 3:1. */
  borderStrong: palette.neutral500,
  divider: palette.neutral200,
  focusRing: palette.secondaryPurple,

  success: palette.successStrong,
  onSuccess: palette.white,
  successSurface: palette.successSurface,

  warning: palette.warningStrong,
  onWarning: palette.white,
  warningSurface: palette.warningSurface,

  error: palette.errorStrong,
  onError: palette.white,
  errorSurface: palette.errorSurface,

  info: palette.primaryPurple,
  onInfo: palette.white,
  infoSurface: palette.infoSurface,

  overlay: 'rgba(23, 19, 34, 0.48)',
  skeleton: palette.neutral100,
} as const;

/**
 * Dark theme: desaturated tonal variants, NOT an inversion.
 * Contrast is asserted independently in the test suite.
 */
export const darkSemanticColors = {
  background: '#121016',
  backgroundSoft: '#17141D',
  surface: '#1D1926',
  surfaceMuted: '#241F2F',
  surfaceRaised: '#2A2436',

  primary: '#B79CF7',
  primaryHover: '#C7B2F9',
  primaryPressed: '#A78BFA',
  primaryDisabled: '#3A3348',
  onPrimary: '#1B1226',
  primarySurface: '#2E2544',
  onPrimarySurface: '#DDD1FB',

  secondary: '#A78BFA',
  onSecondary: '#1B1226',

  accent: '#C4B0F9',

  textPrimary: '#F4F2F8',
  textSecondary: '#B9B3C6',
  textTertiary: '#918AA1',
  textDisabled: '#6A6479',
  textOnDark: '#F4F2F8',
  textLink: '#C7B2F9',

  border: '#332D42',
  borderStrong: '#6E6684',
  divider: '#332D42',
  focusRing: '#C4B0F9',

  success: '#4ADE80',
  onSuccess: '#0A2814',
  successSurface: '#16301F',

  warning: '#FBBF24',
  onWarning: '#2A1B00',
  warningSurface: '#33260C',

  error: '#F87171',
  onError: '#2C0A0A',
  errorSurface: '#361A1A',

  info: '#B79CF7',
  onInfo: '#1B1226',
  infoSurface: '#2E2544',

  overlay: 'rgba(0, 0, 0, 0.64)',
  skeleton: '#241F2F',
} as const;

export type SemanticColorKey = keyof typeof lightSemanticColors;
export type SemanticColors = Record<SemanticColorKey, string>;

export const themes: Record<'light' | 'dark', SemanticColors> = {
  light: lightSemanticColors,
  dark: darkSemanticColors,
};

/**
 * Order status -> colour role. Colour is never the only indicator; the UI always
 * pairs these with an icon and a label.
 */
export const orderStatusColorRole = {
  pending: 'warning',
  confirmed: 'info',
  preparing: 'info',
  ready: 'info',
  delivery_requested: 'info',
  courier_assigned: 'info',
  picked_up: 'info',
  out_for_delivery: 'info',
  delivered: 'success',
  cancelled: 'error',
  delivery_failed: 'error',
} as const;

export type OrderStatusColorRole = typeof orderStatusColorRole;
