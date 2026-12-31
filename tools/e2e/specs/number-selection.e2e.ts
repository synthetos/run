import { test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { numberSelection } from './numberSelection.ts';

test('selecting a number in Stock and Add a tool while disconnected', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await numberSelection(page);
});
