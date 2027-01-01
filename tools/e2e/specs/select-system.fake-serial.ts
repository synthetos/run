/**
 * The file cuts in G54 and the board is in G55 (SY-4): a zero set now would go into G55, so the travel question leads to
 * the choice of the system, and only then to the zero. Selecting is the user's own press.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { motion } from './machineWorker.ts';
import { connect, open, session, zigzag } from './jobFlow.ts';

/** Every G-code line written that selects a system or sets a zero. */
const written = (worker: Worker): Promise<string[]> => worker.evaluate(() => {
  type Port = { endpoint: { transcript: { entries(): { kind: string; data: Uint8Array }[] } } };
  const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
  return registry.ports.at(-1)!.endpoint.transcript.entries().filter((e) => e.kind === 'host-write')
    .map((e) => String.fromCharCode(...e.data).trim()).filter((line) => /^(G5[4-9]|G10)/.test(line));
});

async function travelQuestion(page: Page): Promise<void> {
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  await expect(page.locator('[data-safety="C41"]').first()).toBeVisible();
}

for (const level of ['simple', 'advanced'] as const) {
  test(`in ${level}, the Zero step leads to G54 first, then zeroes in it`, async ({ page }, testInfo) => {
    const worker = await connect(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    expect(await motion(worker, { op: 'selectCoord', system: 2 })).toMatchObject({ ok: true });
    await open(page, zigzag(4, [], ['G54']), 'g54.nc');
    await page.locator('[data-job-step="zero"]').click();
    const zero = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
    const select = page.locator('[data-action="zero-select"]');
    await expect(zero).toBeDisabled();
    await expect(select).toHaveText('Select G54 first');
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await select.scrollIntoViewIfNeeded();
      await expect(select).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`zero-step-${String(width)}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const before = await written(worker);
    await select.click();
    const g54 = page.getByRole('group', { name: 'Work coordinate system' }).getByRole('button', { name: 'G54' });
    await expect(g54).toBeInViewport({ ratio: 1 });
    expect(await written(worker)).toEqual(before);
    await g54.click();
    await expect.poll(() => written(worker)).toEqual([...before, 'G54']);
    await expect(select).toHaveCount(0);
    await expect(zero).toBeEnabled();
    await zero.click();
    await expect.poll(async () => (await written(worker)).at(-1)).toMatch(/^G10 L20 P1 /);
    await expect(page.locator('[data-job-step="zero"]')).toHaveAttribute('data-state', /done|current/);
  });

  test(`in ${level}, a job past travel leads to G54 first, then to its zero`, async ({ page }, testInfo) => {
    const worker = await connect(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    expect(await motion(worker, { op: 'selectCoord', system: 2 })).toMatchObject({ ok: true });
    await expect.poll(() => session(worker)).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, live: { xyzAt: expect.any(Number) } });
    await open(page, zigzag(4, ['G1 X-30 F800'], ['G54']), 'g54.nc');
    await travelQuestion(page);
    await expect(page.locator('[data-action="travel-zero"]')).toHaveCount(0);
    const select = page.locator('[data-action="travel-select"]');
    await expect(select).toHaveText('Select G54 first');
    await page.screenshot({ path: testInfo.outputPath('question.png') });

    const before = await written(worker);
    await select.press('Enter');
    const systems = page.getByRole('group', { name: 'Work coordinate system' });
    const g54 = systems.getByRole('button', { name: 'G54' });
    await expect(systems).toBeFocused();
    await expect(g54).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('offsets.png') });
    // A key still held down selects nothing.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    expect(await written(worker)).toEqual(before);
    await page.keyboard.press('Tab');
    await expect(g54).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => written(worker)).toEqual([...before, 'G54']);
    await expect(g54).toHaveAttribute('aria-pressed', 'true');

    await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
    await expect(page.locator('[data-job="confirm-start-box"]')).toBeEnabled();
    await travelQuestion(page);
    await expect(page.locator('[data-action="travel-zero"]')).toHaveText('Set work zero first');
    await expect(select).toHaveCount(0);
  });
}
