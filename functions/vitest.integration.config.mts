import { defineConfig } from 'vitest/config';

// Run through `npm run test:integration`, which starts the Firestore emulator.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    // The tests share one emulator.
    fileParallelism: false,
    testTimeout: 20000,
    // The Admin SDK otherwise looks for the metadata server of Google Cloud.
    env: { METADATA_SERVER_DETECTION: 'none' },
  },
});
