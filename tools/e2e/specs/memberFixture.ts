import type { Page } from '@playwright/test';
import { expect } from './fixtures.ts';
import { fakeRecords, setupRecord } from './accountRecords.ts';
import { ready } from './helpers.ts';

export async function memberPage(page: Page, theme: 'light' | 'dark', canConnect = false) {
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 800 });
  let member: string | null = 'alice';
  const seed = () => fakeRecords(page, [setupRecord({ dismissed: true })]);
  const alice = await seed();
  await page.route('**/api/session', route => route.fulfill({ json: {
    account: member === null ? null : { subject: 'usr_' + member, display: '@' + member, canConnect }, signIn: true,
  } }));
  await page.route('**/api/identity', route => route.fulfill({ json: {
    identity: member === null ? null : { provider: 'run-session', subject: 'usr_' + member, canConnect },
  } }));
  await page.route('**/auth/logout', route => { member = null; return route.fulfill({ status: 204 }); });
  const view = (id: string) => page.locator('[data-region=rail] [data-view=' + id + ']').click();
  const act = (id: string) => page.locator('[data-action=' + id + ']:visible').first().click();
  async function refresh(next: string | null, navigate = false) {
    member = next;
    if (navigate) { await page.goto('/'); await ready(page); }
    else await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  }
  async function change(next: string | null, navigate = false) {
    await refresh(next, navigate);
    if (next === null) await expect(page.locator('[data-gate=sign-in]')).toBeVisible();
    else await expect(page.locator('.account-button')).toHaveAccessibleName(new RegExp('@' + next));
  }
  async function picture(name: string) {
    const dir = process.env['RUN_VIEW_SHOTS'];
    if (dir) await page.screenshot({ path: dir + '/' + name + '-' + theme + '.png', animations: 'disabled' });
  }
  async function failedRead() {
    await page.route('**/api/session', route => route.fulfill({ status: 503, json: { unavailable: true } }), { times: 1 });
    const failed = page.waitForResponse(r => r.url().endsWith('/api/session') && r.status() === 503);
    await refresh('alice');
    await failed;
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  }
  return { alice, seed, view, act, change, refresh, picture, failedRead };
}
