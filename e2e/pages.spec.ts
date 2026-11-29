import { expect, test } from '@playwright/test';
import { headerTab, openSignedIn } from './helpers';

test.describe('Pages', () => {
  test.beforeEach(async ({ page }) => {
    await openSignedIn(page);
  });

  test('shows which build is running', async ({ page }) => {
    await expect(page.locator('meta[name="build"]')).toHaveAttribute(
      'content',
      /^\w+ \d{4}-\d{2}-\d{2}T/
    );
    await expect(page.locator('.build-info')).toContainText('v');
  });

  test('shows the history page', async ({ page }) => {
    await headerTab(page, 'History').click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.locator('.date-range')).toBeVisible();
  });

  test('shows the reports page', async ({ page }) => {
    await headerTab(page, 'Reports').click();
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByText('Monthly Report')).toBeVisible();
    await expect(page.locator('.date-range')).toBeVisible();
  });

  test('shows the settings page', async ({ page }) => {
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    // Logged once the focus mode settings have looked for the extension.
    const extensionChecked = page.waitForEvent('console', (message) =>
      message.text().startsWith('hasValidExtension')
    );

    await headerTab(page, 'Settings').click();
    await expect(page).toHaveURL(/\/settings$/);
    for (const title of [
      'Preferences',
      'Focus mode',
      'Export / Import',
      'Delete account',
    ]) {
      await expect(page.getByText(title).first()).toBeVisible();
    }

    // The companion Chrome extension is not installed here, and the browser
    // may not even have the `chrome` global. The page has to cope with that.
    await extensionChecked;
    expect(errors).toEqual([]);
  });
});
