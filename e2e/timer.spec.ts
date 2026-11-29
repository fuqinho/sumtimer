import { expect, test } from '@playwright/test';
import {
  activityItem,
  deleteOngoingRecord,
  headerTab,
  iconButton,
  openSignedIn,
} from './helpers';

test.describe('Timer', () => {
  test.beforeEach(async ({ page, request }) => {
    await deleteOngoingRecord(request);
    await openSignedIn(page);
  });

  test('records an activity with a break, then edits and deletes the record', async ({
    page,
  }) => {
    const memo = `E2E memo ${Date.now()}`;
    const ongoing = page.locator('.ongoing-record');

    // Start.
    await iconButton(
      activityItem(page, 'General learning'),
      'play_arrow'
    ).click();
    await expect(ongoing.locator('.text-h6')).toHaveText('General learning');
    await ongoing.locator('textarea').fill(memo);

    // Pause and resume.
    await iconButton(ongoing, 'pause').click();
    await iconButton(ongoing, 'play_arrow').click();
    await expect(iconButton(ongoing, 'pause')).toBeVisible();

    // Finish.
    await iconButton(ongoing, 'stop').click();
    await expect(ongoing).toHaveCount(0);

    // The record is listed in the history of this week.
    await headerTab(page, 'History').click();
    const record = page.locator('.q-item', { hasText: memo });
    await expect(record).toContainText('Learning');
    await expect(record).toContainText('General learning');

    // Edit the memo.
    await iconButton(record, 'edit').click();
    const dialog = page.locator('.q-dialog');
    await dialog.locator('textarea').fill(`${memo} (edited)`);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(record).toContainText(`${memo} (edited)`);

    // Delete it.
    await iconButton(record, 'delete').click();
    await expect(page.getByText(memo)).toHaveCount(0);
  });

  test('discards an ongoing record', async ({ page }) => {
    const ongoing = page.locator('.ongoing-record');
    const walking = activityItem(page, 'Walking');

    await iconButton(walking, 'play_arrow').click();
    await expect(ongoing.locator('.text-h6')).toHaveText('Walking');
    await iconButton(ongoing, 'delete').click();
    await expect(ongoing).toHaveCount(0);

    // Nothing is recorded.
    await expect(walking.locator('.records-num')).toHaveText('0');
  });
});
