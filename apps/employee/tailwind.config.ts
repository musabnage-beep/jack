import { tailwindPreset } from '@jack/tokens/tailwind';
import type { Config } from 'tailwindcss';

/**
 * The preset is the only source of colour, spacing and type in this app.
 *
 * Raw hex in a component class is what makes two dashboards drift apart, so the
 * palette arrives as CSS variables from `@jack/tokens` and nothing here adds to
 * it.
 *
 * The kit's components live outside this app, so its source is scanned too -
 * otherwise every class they use would be purged from the stylesheet and the
 * dashboard would render unstyled, with a build that still reported success.
 */
const config: Config = {
  presets: [tailwindPreset as unknown as Config],
  content: ['./src/**/*.{ts,tsx}', '../../packages/web-kit/src/**/*.{ts,tsx}'],
};

export default config;
