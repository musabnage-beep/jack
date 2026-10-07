/**
 * Motion tokens.
 * Enter uses ease-out, exit uses ease-in, and exits run at ~65% of the enter duration.
 * Only `transform` and `opacity` are animated. Every consumer must honour
 * `prefers-reduced-motion` by collapsing durations to `instant`.
 */

export const duration = {
  instant: 0,
  fast: 150,
  normal: 220,
  slow: 300,
  splash: 1600,
} as const;

export const easing = {
  enter: 'cubic-bezier(0.16, 1, 0.3, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  emphasized: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
} as const;

/** Ratio applied to an enter duration to derive its matching exit duration. */
export const EXIT_DURATION_RATIO = 0.65;

/** Per-item delay when staggering a list reveal. */
export const STAGGER_STEP_MS = 40;

/** Anything slower than this needs a skeleton, not a spinner. */
export const SKELETON_THRESHOLD_MS = 1000;

/** Interaction feedback must be visible within this budget. */
export const FEEDBACK_BUDGET_MS = 100;

export function exitDuration(enterMs: number): number {
  return Math.round(enterMs * EXIT_DURATION_RATIO);
}
