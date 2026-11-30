import { expect, test, type Locator, type Page } from '@playwright/test';
import { headerTab, openSignedIn, openTab } from './helpers';

// Chooses an activity in one of the selects of the import settings.
async function chooseActivity(page: Page, select: Locator, activity: string) {
  await select.click();
  await page
    .locator('.q-menu .q-item', { hasText: new RegExp(` / ${activity}$`) })
    .click();
  await expect(select).toContainText(activity);
}

test.describe('Automatic import', () => {
  test('imports what a source sends, and takes it back', async ({
    page,
    request,
  }) => {
    await openSignedIn(page);
    await headerTab(page, 'Settings').click();
    const settings = page.locator('.import-settings');
    await chooseActivity(page, settings.locator('.import-sleep'), 'Sleep');
    await chooseActivity(page, settings.locator('.import-exercise'), 'Running');

    // The token is what a source sends records with.
    await settings.getByRole('button', { name: /^Issue/ }).click();
    const dialog = page.locator('.q-dialog');
    const token = await dialog.locator('.import-token input').inputValue();
    const endpoint = await dialog
      .locator('.import-endpoint input')
      .inputValue();
    expect(token).toMatch(/^st1\./);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    const toggle = settings.locator('.import-enable');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    // A run of half an hour that just ended, so that it is in the week the
    // history shows. An earlier attempt of this test may have left a record,
    // which a run of the same time would be skipped for.
    const minute = 60 * 1000;
    const end = Date.now() - (1 + 45 * test.info().retry) * minute;
    const title = `E2E run ${Date.now()}`;
    const response = await request.post(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        version: 1,
        source: 'e2e',
        items: [
          {
            id: `run_${Date.now()}`,
            kind: 'exercise',
            type: 'running',
            start: new Date(end - 30 * minute).toISOString(),
            end: new Date(end).toISOString(),
            title,
          },
        ],
      },
    });
    expect(response.status()).toBe(200);
    expect((await response.json()).results[0].status).toBe('imported');

    // The record is listed, and marked as imported.
    await openTab(page, 'History');
    const record = page.locator('.q-item', { hasText: title });
    await expect(record).toContainText('Running');
    await expect(record.locator('.imported-icon')).toBeVisible();

    // A request without the token is refused.
    const refused = await request.post(endpoint, { data: { version: 1 } });
    expect(refused.status()).toBe(401);

    // Taking the import back deletes the record, and disables the import.
    await openTab(page, 'Settings');
    await expect(settings.locator('.import-status')).toContainText('Imported');
    await settings.getByRole('button', { name: 'Undo the import' }).click();
    await page
      .locator('.q-dialog')
      .getByRole('button', { name: 'Undo the import' })
      .click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await openTab(page, 'History');
    await expect(headerTab(page, 'History')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.getByText(title)).toHaveCount(0);
  });
});
