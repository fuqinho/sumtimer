import { defineConfig, devices } from '@playwright/test';
import { signedInState } from './e2e/helpers';

// Run through `npm run test:e2e:emulator`, which starts the Firebase emulators
// with the seed data in e2e/firebase/data/ around this.

// `npm run test:e2e:dev:emulator` tests against the dev server instead of
// dist/, so that changes to the app are picked up while writing tests.
const useDevServer = !!process.env.E2E_DEV_SERVER;
export default defineConfig({
  testDir: './e2e',
  // All tests sign in as the same seeded user, so they must not overlap.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [
    // Signs in once and saves the browser state for the other tests.
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: signedInState },
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command: useDevServer
      ? 'cross-env VITE_USE_EMULATOR=1 vite --port 4173 --strictPort'
      : // Serves dist/, which has to be built with `npm run build:emulator`.
        'vite preview --port 4173 --strictPort',
    // Wait for Vite to print its address rather than polling the URL: in WSL
    // with mirrored networking, connecting to a port nobody listens on yet
    // can hang for minutes instead of being refused.
    wait: { stdout: /localhost:4173/ },
  },
});
