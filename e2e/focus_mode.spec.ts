import { expect, test, type Page } from '@playwright/test';
import { headerTab, openSignedIn } from './helpers';

// The companion Chrome extension cannot be installed here, so the page gets a
// stand-in for what the extension answers through chrome.runtime.
async function stubExtension(page: Page) {
  await page.addInitScript(() => {
    // The extension keeps its state across page loads.
    const enabledKey = 'stub-extension-enabled';
    const reply = (message: { type: string; enabled?: boolean }) => {
      switch (message.type) {
        case 'version':
          return '1.0';
        case 'isFocusModeEnabled':
          return sessionStorage.getItem(enabledKey) === 'true';
        case 'setFocusModeEnabled':
          sessionStorage.setItem(enabledKey, String(!!message.enabled));
          return true;
        case 'getUrlBlockPatterns':
        case 'getTitleBlockPatterns':
        case 'getFocusCategories':
          return [];
        default:
          return true;
      }
    };
    Object.assign(globalThis, {
      chrome: {
        runtime: {
          sendMessage: (
            extensionId: unknown,
            message: { type: string },
            callback: (response: unknown) => void
          ) => setTimeout(() => callback(reply(message)), 0),
        },
      },
    });
  });
}

// The function that issues the token with which the extension signs in. The
// tests answer in its place, to make it succeed or fail.
async function stubIssueCustomToken(page: Page, succeeds: boolean) {
  await page.route('**/issueCustomToken', (route) =>
    succeeds
      ? route.fulfill({ json: { result: 'custom-token' } })
      : route.fulfill({
          status: 500,
          json: { error: { status: 'INTERNAL', message: 'INTERNAL' } },
        })
  );
}

test.describe('Focus mode', () => {
  async function openSettings(page: Page) {
    await openSignedIn(page);
    await headerTab(page, 'Settings').click();
    const toggle = page
      .locator('.q-item', { hasText: 'Focus mode' })
      .getByRole('switch');
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    return toggle;
  }

  test('can be enabled, and saves the settings of the extension', async ({
    page,
  }) => {
    await stubExtension(page);
    await stubIssueCustomToken(page, true);
    const toggle = await openSettings(page);

    await toggle.click();
    const save = page.getByRole('button', {
      name: 'Update extension settings',
    });
    await expect(save).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    await save.click();
    await expect(page.locator('.q-notification')).toContainText(
      'Successfully updated extension settings.'
    );

    // Still enabled after loading the page again.
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  test('is switched back off when it cannot be enabled', async ({ page }) => {
    await stubExtension(page);
    await stubIssueCustomToken(page, false);
    const toggle = await openSettings(page);

    await toggle.click();
    await expect(page.locator('.q-notification')).toContainText(
      'Failed to enable focus mode.'
    );
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(
      page.getByRole('button', { name: 'Update extension settings' })
    ).toHaveCount(0);
  });
});
