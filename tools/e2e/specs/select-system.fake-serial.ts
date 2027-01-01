/**
 * The file cuts in G54 and the board is in G55 (SY-4): a zero set now would go into G55. In the Zero step one press
 * selects G54; the travel question at Start leads to the choice in Offsets, which is the user's own press.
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

/** From now on the board does not get a G54 (true), or gets everything again. */
const loseSelections = (worker: Worker, lose: boolean): Promise<void> => worker.evaluate((on) => {
  type Endpoint = { hostWrite(bytes: Uint8Array): void; keep?: (bytes: Uint8Array) => void };
  const { ports } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: Endpoint }[] } }).__RUN_FAKE_SERIAL__;
  const endpoint = ports.at(-1)!.endpoint;
  const send = endpoint.keep ??= endpoint.hostWrite.bind(endpoint);
  endpoint.hostWrite = on ? (bytes) => { if (new TextDecoder().decode(bytes).trim() !== 'G54') send(bytes); } : send;
}, lose);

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
    // One blue button at a time: Next works, and is blue again once G54 is selected.
    const next = page.locator('[data-action="job-step-next"]');
    await expect(next).toBeEnabled();
    await expect(next).not.toHaveClass(/primary/);
    const place = await next.boundingBox();
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await select.scrollIntoViewIfNeeded();
      await expect(select).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`zero-step-${String(width)}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(select).toHaveAttribute('title', 'The file cuts in G54. The board is in G55.');
    const jogPad = page.locator('.sec-jog').first();
    await expect(jogPad).toBeVisible();
    // The press is the selection. The board never gets this one: nothing is zeroed in the wrong system, and it says so.
    const before = await written(worker);
    await loseSelections(worker, true);
    await select.click();
    await expect(page.locator('[data-position="note"]')).toHaveText('G54 was not selected. Press again.', { timeout: 15_000 });
    await expect(select).toBeEnabled();
    await expect(zero).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('not-answered.png') });
    await loseSelections(worker, false);
    await select.click();
    await expect.poll(async () => (await written(worker)).length).toBeGreaterThan(before.length);
    await expect(select).toHaveCount(0);
    await expect(next).toHaveClass(/primary/);
    expect(await next.boundingBox()).toEqual(place); // only its colour changes
    await expect(zero).toBeEnabled();
    expect(new Set((await written(worker)).slice(before.length))).toEqual(new Set(['G54']));
    // Offsets stays closed: the next step is to jog.
    await expect(jogPad).toBeVisible();
    await expect(page.getByRole('group', { name: 'Work coordinate system' })).not.toBeVisible();
    await expect(page.locator('[data-position="note"]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('selected.png') });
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
    // One question with one Start (owner, 2026-12-31): this button is last and blue, and Cancel has the focus.
    await expect(page.locator('.motion-confirm-actions button').last()).toHaveText('Select G54 first');
    await expect(page.locator('[data-action="travel-cancel"]')).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath('question.png') });

    const before = await written(worker);
    await select.press('Enter');
    const systems = page.getByRole('group', { name: 'Work coordinate system' });
    const g54 = systems.getByRole('button', { name: 'G54' });
    await expect(systems).toBeFocused();
    await expect(g54).toBeInViewport({ ratio: 1 });
    await expect(g54).toHaveCSS('outline-style', 'solid');
    await expect(systems.getByRole('button', { name: 'G56' })).toHaveCSS('outline-style', 'none');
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
    await expect(g54).toHaveCSS('outline-style', 'none');

    await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
    await expect(page.locator('[data-job="confirm-start-box"]')).toBeEnabled();
    await travelQuestion(page);
    await expect(page.locator('[data-action="travel-zero"]')).toHaveText('Set work zero first');
    await expect(select).toHaveCount(0);
  });
}
