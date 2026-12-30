import { defineConfig } from 'vitest/config';

/**
 * Isolated Vitest v5 Tinybench configuration so `npm run bench:perf` executes
 * Node-only performance benchmarks without booting Miniflare/workerd.
 */
export default defineConfig({
  test: {
    environment: 'node',
    benchmark: {
      include: ['tests/bench/**/*.bench.ts'],
    },
  },
});
