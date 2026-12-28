import type { Page, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { connect } from './wizardPage.ts';

// Force the ordering at the worker boundary. Loopback cannot complete the hosted C1 flow.
export async function delayedLogout(page: Page, worker: Worker) {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/auth/logout', async route => {
    await wait;
    await route.fulfill({ status: 204 });
  });
  const posting = page.waitForRequest('**/auth/logout');
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-screen="settings"] [data-action="sign-out"]').click();
  await posting;
  await connect(worker);
  await expect(page.locator('.stop-button.pause')).toBeEnabled();
  const response = page.waitForResponse('**/auth/logout');
  release();
  await response;
  return '[data-gate="sign-in"]';
}
