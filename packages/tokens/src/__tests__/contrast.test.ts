import { describe, expect, it } from 'vitest';
import {
  WCAG_AA_LARGE,
  WCAG_AA_NORMAL,
  WCAG_NON_TEXT,
  contrastRatio,
  hexToRgb,
  themes,
  type SemanticColors,
} from '../index.js';

/**
 * Every text role paired with every surface it is allowed to appear on.
 * If a pair is not listed here, the UI is not permitted to render it.
 */
const bodyTextPairs: Array<[fg: keyof SemanticColors, bg: keyof SemanticColors]> = [
  ['textPrimary', 'background'],
  ['textPrimary', 'backgroundSoft'],
  ['textPrimary', 'surface'],
  ['textPrimary', 'surfaceMuted'],
  ['textSecondary', 'background'],
  ['textSecondary', 'backgroundSoft'],
  ['textSecondary', 'surface'],
  ['textSecondary', 'surfaceMuted'],
  ['textLink', 'background'],
  ['textLink', 'surface'],
  ['onPrimary', 'primary'],
  ['onPrimary', 'primaryHover'],
  ['onPrimary', 'primaryPressed'],
  ['onSecondary', 'secondary'],
  ['onPrimarySurface', 'primarySurface'],
  ['onSuccess', 'success'],
  ['onWarning', 'warning'],
  ['onError', 'error'],
  ['onInfo', 'info'],
  ['success', 'successSurface'],
  ['warning', 'warningSurface'],
  ['error', 'errorSurface'],
  ['info', 'infoSurface'],
  ['success', 'background'],
  ['warning', 'background'],
  ['error', 'background'],
];

const largeTextPairs: Array<[fg: keyof SemanticColors, bg: keyof SemanticColors]> = [
  ['textTertiary', 'background'],
  ['textTertiary', 'surface'],
];

/** Borders, dividers and focus rings are non-text UI and need >= 3:1. */
const nonTextPairs: Array<[fg: keyof SemanticColors, bg: keyof SemanticColors]> = [
  ['borderStrong', 'background'],
  ['borderStrong', 'surface'],
  ['focusRing', 'background'],
  ['focusRing', 'surface'],
];

describe('contrastRatio', () => {
  it('returns 21 for black on white', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  });

  it('returns 1 for identical colours', () => {
    expect(contrastRatio('#6D28D9', '#6D28D9')).toBeCloseTo(1, 5);
  });

  it('is symmetric', () => {
    expect(contrastRatio('#6D28D9', '#FFFFFF')).toBeCloseTo(
      contrastRatio('#FFFFFF', '#6D28D9'),
      10,
    );
  });

  it('expands 3-digit hex', () => {
    expect(hexToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('rejects malformed hex', () => {
    expect(() => hexToRgb('#12345')).toThrow(/Invalid hex colour/);
  });
});

describe.each(['light', 'dark'] as const)('%s theme accessibility', (themeName) => {
  const theme = themes[themeName];

  it.each(bodyTextPairs)('body text %s on %s meets AA 4.5:1', (fg, bg) => {
    const ratio = contrastRatio(theme[fg], theme[bg]);
    expect(
      ratio,
      `${themeName}.${fg} (${theme[fg]}) on ${themeName}.${bg} (${theme[bg]}) = ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });

  it.each(largeTextPairs)('large text %s on %s meets 3:1', (fg, bg) => {
    const ratio = contrastRatio(theme[fg], theme[bg]);
    expect(
      ratio,
      `${themeName}.${fg} on ${themeName}.${bg} = ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_AA_LARGE);
  });

  it.each(nonTextPairs)('non-text %s on %s meets 3:1', (fg, bg) => {
    const ratio = contrastRatio(theme[fg], theme[bg]);
    expect(
      ratio,
      `${themeName}.${fg} on ${themeName}.${bg} = ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(WCAG_NON_TEXT);
  });

  it('defines every semantic role', () => {
    for (const [key, value] of Object.entries(theme)) {
      expect(value, `${themeName}.${key} is empty`).toBeTruthy();
    }
  });

  it('dark theme is tonal, not an inversion of light', () => {
    if (themeName !== 'dark') return;
    // A naive inversion would make the dark background the exact complement of white.
    expect(themes.dark.background).not.toBe('#000000');
    expect(themes.dark.surface).not.toBe(themes.light.textPrimary);
  });
});

describe('accent colour guard rails', () => {
  it('lavender is intentionally NOT usable as body text on white', () => {
    // Documents why #A78BFA never appears in a text role: it is 2.51:1 on white.
    expect(contrastRatio('#A78BFA', '#FFFFFF')).toBeLessThan(WCAG_AA_NORMAL);
  });

  it('no light-theme text role is set to the raw lavender accent', () => {
    const textRoles: Array<keyof SemanticColors> = [
      'textPrimary',
      'textSecondary',
      'textTertiary',
      'textLink',
    ];
    for (const role of textRoles) {
      expect(themes.light[role].toUpperCase()).not.toBe('#A78BFA');
    }
  });
});
