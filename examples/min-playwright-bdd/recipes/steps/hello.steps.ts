import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

const { Given, Then } = createBdd();

Given('I open the hello page', async ({ page }) => {
  await page.goto('data:text/html,<h1>hello from data url</h1>');
});

Then('I see {string}', async ({ page }, text: string) => {
  await expect(page.getByText(text)).toBeVisible();
});
