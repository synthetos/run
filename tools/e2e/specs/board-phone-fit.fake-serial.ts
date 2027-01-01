import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, useMesh } from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');
test.use({ hasTouch: true });

async function picture(page: Page, name: string) {
  const dir = process.env['PHONE_FIT'];
  if (!dir) return;
  for (const theme of ['dark', 'light']) {
    await page.evaluate(t => { document.documentElement.dataset['theme'] = t; }, theme);
    await page.screenshot({ path: dir + '/' + name + '-' + theme + '.png', animations: 'disabled' });
  }
}

test('a finger on the Coolant name picks it without a second label over it', async ({ page }) => {
  await useMesh(page);
  await connect(page, { eeprom: { __layout: 10003, '1pm': 0, '2pm': 0, '3pm': 0, '4pm': 0 } });
  const c = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchCancel', ...touchPoints: {x:number;y:number}[]) =>
    c.send('Input.dispatchTouchEvent', { type, touchPoints });
  const icon = page.locator('[data-part=coolant] img');
  for (const height of [780, 740, 667]) {
    await page.setViewportSize({ width: 390, height });
    await icon.scrollIntoViewIfNeeded();
    const b = (await icon.boundingBox())!;
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await touch('touchStart', { x, y });
    await touch('touchMove', { x, y: y - 20 });
    const target = page.locator('.bs-room [data-free=true][data-kind=coolant]');
    const name = target.locator('b');
    await expect(name).toBeVisible();
    const box = (await name.boundingBox())!;
    await touch('touchMove', { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect.soft(target).toHaveAttribute('data-over', 'true', { timeout: 1000 });
    await expect.soft(page.locator('.bs-room [data-kind=spindle] b')).toBeHidden({ timeout: 500 });
    if (height === 780) await picture(page, 'coolant');
    await touch('touchCancel');
  }
});

async function tabThroughPanel(page: Page) {
  const body = page.locator('.bs-body');
  await page.locator('.board-view').evaluate(el => { el.scrollTop = 0; });
  await body.locator('button').first().focus();
  let count = 0;
  for (; count < 24; count++) {
    const focused = body.locator(':focus');
    if (!await focused.count()) break;
    const bottom = await focused.evaluate(el => el.getBoundingClientRect().bottom);
    const top = (await page.locator('.bs-issue').boundingBox())!.y;
    expect.soft(bottom).toBeLessThanOrEqual(top + 1);
    await page.keyboard.press('Tab');
  }
  expect(count).toBeGreaterThanOrEqual(4);
}

test('two homing conflicts are counted and Tab keeps controls clear of the pinned actions', async ({ page }) => {
  await useMesh(page);
  await connect(page, { eeprom: { __layout: 10003, xsn: 1, xsx: 0, ysn: 1, ysx: 0, zsn: 0 } });
  const panel = page.locator('.bs-panel');
  const press = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  for (const axis of ['X', 'Y']) {
    if (axis === 'Y') await press('Close');
    await panel.locator('[data-part=switch]').click();
    await press(axis + ' max');
    await press('Both');
  }
  const issues = panel.locator('.bs-issue');
  await expect(issues.locator('button')).toHaveCount(2);
  for (const [width, height] of [[390, 740], [375, 600]] as const) {
    await page.setViewportSize({ width, height });
    await tabThroughPanel(page);
    await issues.evaluate(el => { el.scrollTop = 0; });
    await expect.soft(issues.getByText('1 of 2', { exact: true })).toBeInViewport({ ratio: 1, timeout: 500 });
    await expect.soft(issues.locator('button').first()).toBeInViewport({ ratio: 1 });
    if (width === 375) await picture(page, 'two');
  }
  await issues.locator('button').first().tap();
  await expect(issues.locator('button')).toHaveCount(1);
  await expect(issues).not.toContainText('of 2');
  await expect(panel.locator('.bs-write')).toBeDisabled();
  await issues.locator('button').tap();
  await expect(panel.locator('.bs-write')).toBeEnabled();
});
