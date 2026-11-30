import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

// The user in the seed data (e2e/firebase/data/).
export const testUser = {
  uid: 'eLwIt5JlzUA3WVTOOyptTxTrO8Cm',
  email: 'demo-sumtimer@example.com',
};

const firestoreDocuments =
  'http://localhost:8080/v1/projects/demo-sumtimer/databases/(default)/documents';

// Where the "setup" project saves the signed-in browser state. The other
// tests start from it, so only a few of them go through the sign-in popup.
export const signedInState = 'playwright/.auth/user.json';

export function signInButton(page: Page): Locator {
  return page.getByRole('toolbar').getByRole('button', { name: 'Sign in' });
}

// Signs in with Google as a user would. The Auth emulator shows its own
// account chooser instead of Google's, listing the seeded user.
// The chooser loads scripts from public CDNs, so this can take seconds. Tests
// that are not about signing in should use openSignedIn() instead.
export async function signIn(page: Page) {
  await page.goto('/');
  await signInButton(page).click();
  const popupPromise = page.waitForEvent('popup');
  await page.locator('.q-menu .signin-btn').click();
  const popup = await popupPromise;
  const account = popup.locator('.js-reuse-account', {
    hasText: testUser.email,
  });
  // The chooser ignores a click made before it has finished setting up, so
  // click again until it closes itself.
  await expect(async () => {
    if (popup.isClosed()) return;
    const closed = popup.waitForEvent('close', { timeout: 2000 });
    closed.catch(() => undefined); // Reported by the await below.
    await account.click();
    await closed;
  }).toPass({ timeout: 15000 });
  await expect(signInButton(page)).toHaveCount(0);
}

// Opens the app in a test that starts from the signed-in state.
export async function openSignedIn(page: Page) {
  await page.goto('/');
  await expect(page.locator('.q-item.activity').first()).toBeVisible();
  await expect(signInButton(page)).toHaveCount(0);
}

export async function signOut(page: Page) {
  await page.locator('header .q-toolbar .q-item.q-item--clickable').click();
  await page
    .locator('.q-menu .q-item__section', { hasText: 'Sign out' })
    .click();
}

// Drops a timer session left behind by an earlier (failed) test.
export async function deleteOngoingRecord(request: APIRequestContext) {
  const response = await request.delete(
    `${firestoreDocuments}/ongoings/${testUser.uid}`,
    // The emulator skips the security rules for this token.
    { headers: { Authorization: 'Bearer owner' } }
  );
  expect(response.ok()).toBeTruthy();
}

export function headerTab(page: Page, label: string): Locator {
  return page.locator('header .q-tab', { hasText: label });
}

// Opens a page from where the current one was scrolled down: the header
// hides then, and shows again at the top.
export async function openTab(page: Page, label: string) {
  // As a string: the tests are not compiled for a browser.
  await page.evaluate('window.scrollTo(0, 0)');
  const tab = headerTab(page, label);
  await expect(tab).toBeInViewport();
  await tab.click();
}

export function activityItem(page: Page, label: string): Locator {
  return page.locator('.q-item.activity', { hasText: label });
}

// Quasar renders a Material icon as a ligature, so the icon name is the text.
export function iconButton(parent: Page | Locator, icon: string): Locator {
  return parent.locator('button', { hasText: icon });
}
