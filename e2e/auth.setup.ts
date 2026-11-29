import { test as setup } from '@playwright/test';
import { signedInState, signIn } from './helpers';

setup('sign in', async ({ page }) => {
  await signIn(page);
  // Firebase Auth keeps the session in IndexedDB.
  await page.context().storageState({ path: signedInState, indexedDB: true });
});
