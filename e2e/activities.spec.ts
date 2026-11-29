import { expect, test } from '@playwright/test';
import { activityItem, headerTab, iconButton, openSignedIn } from './helpers';

test.describe('Activities', () => {
  test.beforeEach(async ({ page }) => {
    await openSignedIn(page);
  });

  test('adds and deletes a category and an activity', async ({ page }) => {
    const category = `E2E category ${Date.now()}`;
    const activity = `E2E activity ${Date.now()}`;
    const dialog = page.locator('.q-dialog');
    const categoryTab = page.locator('.category-tab', { hasText: category });

    await headerTab(page, 'Activities').click();

    // Add a category.
    await page.locator('button', { hasText: 'Add category' }).click();
    await expect(dialog).toContainText('Create category');
    await dialog
      .locator('.q-field', { hasText: 'Category name' })
      .locator('input')
      .fill(category);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // Add an activity to it.
    await categoryTab.click();
    await expect(page).toHaveURL(/\/activities\/c\//);
    await page.locator('button', { hasText: 'Add activity' }).click();
    await expect(dialog).toContainText('Create activity');
    // The category of the current tab is preselected.
    await expect(dialog).toContainText(category);
    await dialog
      .locator('.q-field', { hasText: 'Activity name' })
      .locator('input')
      .fill(activity);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(activityItem(page, activity)).toContainText(category);

    // It is also listed in the home page.
    await headerTab(page, 'Home').click();
    await expect(activityItem(page, activity)).toBeVisible();

    // Delete the activity.
    await headerTab(page, 'Activities').click();
    await iconButton(activityItem(page, activity), 'more_vert').click();
    await page.locator('.q-menu .q-item', { hasText: 'Delete' }).click();
    await expect(activityItem(page, activity)).toHaveCount(0);

    // Delete the category.
    await categoryTab.click();
    const categoryHeader = page
      .locator('.text-h6', { hasText: category })
      .locator('..');
    await iconButton(categoryHeader, 'edit').click();
    await expect(dialog).toContainText('Edit category');
    await iconButton(dialog, 'delete').click();
    await expect(categoryTab).toHaveCount(0);
    await expect(page).toHaveURL(/\/activities$/);
  });
});
