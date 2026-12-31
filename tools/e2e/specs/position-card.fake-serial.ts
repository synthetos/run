import type { Page, TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { selectRotaryProfile } from './rotaryProfile.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { connect, open, PORT, session, start } from './jobFlow.ts';

function fullyVisible(options: Element[]) {
  return options.every(option => {
    const rect = option.getBoundingClientRect();
    const rail = option.closest('.run-inspector')!.getBoundingClientRect();
    return rect.top >= Math.max(0, rail.top) && rect.bottom <= Math.min(innerHeight, rail.bottom)
      && rect.left >= rail.left && rect.right <= rail.right
      && document.elementFromPoint(rect.x + rect.width / 2, rect.top + 1) === option
      && document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 1) === option;
  });
}

for (const axes of [3, 4]) test(`Position shows reported coordinates at both levels with ${axes} axes`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  if (axes === 4) await selectRotaryProfile(page);
  const worker = await machineWorker(page);
  await request(worker, { v: 3, kind: 'open', port: PORT });
  await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  const card = page.locator('.sec-position');
  const rail = () => card.evaluate(node => {
    const el = node.closest('.run-inspector')!;
    return [el.scrollHeight, el.scrollTop, node.getBoundingClientRect().height];
  });
  const fits = async () => {
    expect(await card.evaluate(node => [document.documentElement, document.body, node]
      .map(el => [el.tagName, el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])
      .filter(([, y, x]) => Number(y) > 1 || Number(x) > 1))).toEqual([]);
  };
  const select = card.getByRole('button', { name: 'Work coordinate system' });
  await expect(card.locator('[data-position-axis]')).toHaveCount(axes);
  await worker.evaluate(() => {
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { device: { setMachinePosition(p: Record<string, number>): void } } }[] } }).__RUN_FAKE_SERIAL__;
    fake.ports.at(-1)?.endpoint.device.setMachinePosition({ x: -9999.999, y: 115 });
  });
  await expect(card.locator('[data-position=work]').first()).toHaveText('−9999.999');
  for (const level of ['simple', 'advanced']) {
    await page.locator('[data-action=ui-level-' + level + ']').click();
    await expect(card.locator('[data-position=machine]')).toHaveCount(level === 'simple' ? 0 : axes);
    await expect(select).toHaveCount(level === 'simple' ? 0 : 1);
    await fits();
    if (level === 'advanced') {
      await expect(select).toHaveText('G54');
      const before = await rail();
      await select.click();
      await fits();
      expect(await rail()).toEqual(before);
      await expect(card.getByRole('option')).toHaveText(['G54','G55','G56','G57','G58','G59']);
      expect(await card.getByRole('option').evaluateAll(fullyVisible)).toBe(true);
      await select.click();
      await expect(card.getByText('Machine, mm')).toBeVisible();
    }
    await captureLevel(page, testInfo, level, axes);
  }
  const changes = async () => (await writes(worker)).filter(w => /^G5[4-9]\b/.test(w));
  const initial = await changes();
  // Escape always pauses (T-S18), even here. It must not select a coordinate system.
  await select.click();
  await page.keyboard.press('Escape');
  await expect(select).toBeFocused();
  await expect(card.getByRole('listbox')).toHaveCount(0);
  for (const action of ['closed', 'Tab', 'outside', 'Enter']) {
    if (action !== 'closed') await select.click();
    for (const key of ['ArrowRight','ArrowLeft','g','5','ArrowUp','End','Home','ArrowDown']) await page.keyboard.press(key);
    expect(await changes()).toEqual(initial);
    if (action === 'outside') await card.getByText('Machine, mm').click();
    else if (action !== 'closed') await page.keyboard.press(action);
    await expect(card.getByRole('listbox')).toHaveCount(0);
  }
  await expect(select).toHaveText('G55');
  await expect(select).toBeFocused();
  expect((await changes()).slice(initial.length)).toEqual(['G55\n']);
  await page.locator('[data-action=ui-level-simple]').click();
  await expect(card.locator('[data-position=wcs]')).toHaveText('G55');
  await page.locator('[data-action=ui-level-advanced]').click();
  await select.click();
  await card.getByRole('option', { name: 'G56' }).click();
  await expect(select).toHaveText('G56');
});

test('Position keeps work inches distinct from machine mm', async ({ page }) => {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'G21 G90\nG20\nG1 X0.5 F10\nM30\n', 'inches.nc');
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0).toBeGreaterThanOrEqual(3);
  const card = page.locator('.sec-position');

  await expect(card.getByText('Work, in')).toBeVisible();
  await expect(card.getByText('Machine, mm')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Work coordinate system' })).toBeDisabled();
  await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' });
});

function writes(worker: import('@playwright/test').Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

async function captureLevel(page: Page, testInfo: TestInfo, level: string, axes: number) {
  const card = page.locator('.sec-position');
  for (const theme of ['light', 'dark']) {
    const appearance = () => page.evaluate(() => document.documentElement.dataset['theme'] ??
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    if (await appearance() !== theme) await page.locator('[data-theme-toggle]').click();
    await expect.poll(appearance).toBe(theme);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
    });
    if (level === 'advanced') {
      for (const tab of ['live', 'home', 'zero', 'spindle', 'jog']) {
        await page.locator('#insp-tab-' + tab).click();
        const overflow = await page.locator('.run-inspector').evaluate(el =>
          [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
        expect(overflow, tab).toEqual([0, 0]);
        await page.screenshot({animations:'disabled', path:testInfo.outputPath(axes + '-' + (tab === 'live' ? 'status' : tab) + '-' + theme + '.png')});
      }
    }
    const widths = await card.locator('[data-position-axis=x] [data-position]').evaluateAll(cells => cells.map(c => {
      const range = document.createRange();
      range.selectNodeContents(c);
      return { text: range.getBoundingClientRect().width, available: c.clientWidth };
    }));
    for (const cell of widths) expect(cell.text).toBeLessThanOrEqual(cell.available);
    writeFileSync(testInfo.outputPath(level + '-' + theme + '.json'), JSON.stringify(widths));
    await page.screenshot({animations:'disabled', path:testInfo.outputPath(`${axes}-${level}-${theme}.png`)});
  }
}

test('Space chooses once and leaving idle closes the list without choosing', async ({ page }) => {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const picker = page.getByRole('button', { name: 'Work coordinate system' });
  const choices = () => page.locator('.sec-position [role=option]');
  await picker.click();
  await expect(choices()).toHaveCount(6);
  expect(await choices().evaluateAll(fullyVisible)).toBe(true);
  const list = (await page.locator('.sec-position [role=listbox]').boundingBox())!;
  const button = (await picker.boundingBox())!;
  expect(list.y >= button.y + button.height || list.y + list.height <= button.y, 'the list leaves its button clear').toBe(true);
  const changes = async () => (await writes(worker)).filter(w => /^G5[4-9]\b/.test(w));
  const initial = await changes();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(picker).toHaveText('G55');
  await expect.poll(() => session(worker)).toMatchObject({ motion: null, live: { xyzAt: expect.any(Number) } });
  await picker.click();
  await page.keyboard.press('End');
  await expect(choices().last()).toHaveClass('highlight');
  const jog = await request(worker, { v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 60 } });
  expect(jog, JSON.stringify(jog)).toMatchObject({ ok: true });
  await expect(choices()).toHaveCount(0);
  await expect(picker).toBeFocused();
  expect((await changes()).slice(initial.length)).toEqual(['G55\n']);
});
