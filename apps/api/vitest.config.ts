import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `scripts` is in the list for the guards in front of the destructive
    // operational scripts: they are pure, they decide whether a mutation is
    // allowed at all, and they are the one part of that directory that has to
    // be proven without a live database.
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    // Unit tests must not inherit the developer's local .env.
    env: {},
  },
});
