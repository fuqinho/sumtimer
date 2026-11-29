import { expect, test } from '@playwright/test';
import { openSignedIn, signIn, signInButton, signOut } from './helpers';

test.describe('Login', () => {
  // Start signed out to go through the real sign-in flow.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('can sign in with Google', async ({ page }) => {
    await page.goto('/');
    await expect(signInButton(page)).toBeVisible();
    await expect(page.locator('.q-item.activity')).toHaveCount(0);

    await signIn(page);
    // The login button disappears, and the preset activities are listed.
    await expect(signInButton(page)).toHaveCount(0);
    await expect(page.locator('.q-item.activity')).toHaveCount(8);
  });
});

test.describe('Logout', () => {
  test('hides activities after signing out', async ({ page }) => {
    await openSignedIn(page);

    // There should be 8 preset activities.
    const activities = page.locator('.q-item.activity');
    await expect(activities).toHaveCount(8);
    await expect(activities.filter({ hasText: 'General work' })).toHaveCount(1);
    await expect(activities.filter({ hasText: 'House cleaning' })).toHaveCount(
      1
    );

    await signOut(page);
    await expect(signInButton(page)).toBeVisible();
    // Preset activities should disappear.
    await expect(activities).toHaveCount(0);
  });
});
