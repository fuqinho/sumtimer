import { defineConfig } from 'cypress';
import admin from 'firebase-admin';
import { plugin as cypressFirebasePlugin } from 'cypress-firebase';
require('dotenv').config();

export default defineConfig({
  // Sign-in state is synced between the test runner and the app through
  // browser storage, which is occasionally slow. Retry before failing a run.
  retries: { runMode: 2, openMode: 0 },
  // The first requests to freshly started emulators are slow.
  defaultCommandTimeout: 10000,
  e2e: {
    specPattern: 'cypress/e2e/**/*.{cy,spec}.{js,jsx,ts,tsx}',
    baseUrl: 'http://localhost:4173',
    supportFile: 'cypress/support/e2e.ts',
    setupNodeEvents(on, config) {
      config.env = process.env;
      cypressFirebasePlugin(on, config, admin);
    },
  },
  env: {
    TEST_UID: 'eLwIt5JlzUA3WVTOOyptTxTrO8Cm',
  },
});
