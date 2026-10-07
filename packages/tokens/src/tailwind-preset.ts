/**
 * Tailwind preset consumed by both dashboards.
 * Colours resolve to CSS variables so a single `data-theme` switch flips light/dark
 * without a rebuild. Raw hex is never written in a component class.
 */

import { lightSemanticColors, type SemanticColorKey } from './colors.js';
import { borderWidth, breakpoint, radius, shadow, spacing, zIndex } from './layout.js';
import { duration, easing } from './motion.js';
import { fontFamily, fontSize, fontWeight, letterSpacing, lineHeight } from './typography.js';

export function cssVarName(key: string): string {
  return `--jm-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
}

const colorVars = Object.fromEntries(
  (Object.keys(lightSemanticColors) as SemanticColorKey[]).map((key) => [
    key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`),
    `var(${cssVarName(key)})`,
  ]),
) as Record<string, string>;

const px = (value: number): string => `${value / 16}rem`;

export const tailwindPreset = {
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    screens: {
      sm: `${breakpoint.mobile}px`,
      md: `${breakpoint.tablet}px`,
      lg: `${breakpoint.laptop}px`,
      xl: `${breakpoint.desktop}px`,
    },
    extend: {
      colors: colorVars,
      spacing: Object.fromEntries(Object.entries(spacing).map(([k, v]) => [k, px(v)])),
      borderRadius: Object.fromEntries(
        Object.entries(radius).map(([k, v]) => [k, v >= 999 ? '9999px' : px(v)]),
      ),
      borderWidth: Object.fromEntries(Object.entries(borderWidth).map(([k, v]) => [k, `${v}px`])),
      boxShadow: shadow,
      zIndex: Object.fromEntries(Object.entries(zIndex).map(([k, v]) => [k, String(v)])),
      fontFamily: {
        sans: fontFamily.sans.split(',').map((f) => f.trim().replace(/^'|'$/g, '')),
        arabic: fontFamily.arabic.split(',').map((f) => f.trim().replace(/^'|'$/g, '')),
      },
      fontSize: Object.fromEntries(Object.entries(fontSize).map(([k, v]) => [k, px(v)])),
      fontWeight: Object.fromEntries(Object.entries(fontWeight).map(([k, v]) => [k, String(v)])),
      lineHeight: Object.fromEntries(Object.entries(lineHeight).map(([k, v]) => [k, String(v)])),
      letterSpacing: Object.fromEntries(
        Object.entries(letterSpacing).map(([k, v]) => [k, `${v / 16}rem`]),
      ),
      transitionDuration: Object.fromEntries(
        Object.entries(duration).map(([k, v]) => [k, `${v}ms`]),
      ),
      transitionTimingFunction: easing,
    },
  },
  plugins: [],
};

export default tailwindPreset;
