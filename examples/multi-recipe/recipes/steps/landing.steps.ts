import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

const { Given, Then } = createBdd();

Given('I open the landing page', async ({ page }) => {
  const url = process.env['LANDING_URL'] ?? 'http://web';
  await page.goto(url);
});

Then('I see {string}', async ({ page }, text: string) => {
  await expect(page.getByText(text)).toBeVisible();
});
