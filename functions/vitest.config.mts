import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // test/integration needs the Firestore emulator: see vitest.integration.config.mts.
    include: ['test/unit/**/*.test.ts'],
  },
});
