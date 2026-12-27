import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker } from './machineWorker.ts';
import { connect } from './wizardPage.ts';

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): Entry[] } } };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return (registry.ports[0]?.endpoint.transcript.entries() ?? [])
      .filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data));
  });
}

const opener = '[data-action="add-tool"]';

async function openEditor(page: Page, width: number) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  const worker = await machineWorker(page);
  await connect(worker);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-tools').click();
  await page.locator(opener).click();
  await expect(page.locator('.tool-modal h2')).toHaveText('Add a tool');
  await expect(page.locator('.tool-modal [data-tool-field="number"]')).toBeFocused();
  return worker;
}

async function closed(page: Page) {
  await expect(page.locator('.tool-modal')).toHaveCount(0);
  await expect(page.locator(opener)).toBeFocused();
}

// The editor has always trapped Tab. The capture-phase Escape pause must still work inside it.
async function tabCycle(page: Page) {
  const first = page.locator('[data-action="tool-units-mm"]');
  const last = page.locator('[data-action="save-tool"]');
  for (let i = 0; i < 40 && !(await last.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.tool-modal')))).toBe(true);
  }
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
}

for (const width of [1280, 390]) {
  for (const action of ['Pause', 'Stop job']) {
    test(`Add a tool leaves ${action} clickable at ${width}px`, async ({ page }) => {
      const colorScheme = action === 'Pause' ? 'light' : 'dark';
      await page.emulateMedia({ colorScheme });
      const worker = await openEditor(page, width);
      const shots = process.env['TOOL_STOP_SHOTS'];
      if (shots) await page.screenshot({ path: `${shots}-${width}-${colorScheme}.png`, animations: 'disabled' });

      const strip = page.locator('[data-region="machine-strip"]');
      const button = strip.locator(action === 'Pause' ? '.stop-button.pause' : '[data-action="stop-job"]');
      await expect(button).toBeEnabled();
      const before = (await writes(worker)).length;
      const point = await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, blocker: el.contains(hit) ? null : hit?.className ?? 'outside viewport' };
      });
      expect.soft(point.blocker).toBeNull();
      await page.mouse.click(point.x, point.y);
      await expect.poll(async () => (await writes(worker)).slice(before)).toContain('!');
      if (action === 'Stop job') await expect.poll(async () => (await writes(worker)).slice(before)).toContain('M5\n');
    });
  }

  test(`Escape pauses from the tool number field and restores focus at ${width}px`, async ({ page }) => {
    const worker = await openEditor(page, width);
    const before = (await writes(worker)).length;
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await writes(worker)).slice(before)).toContain('!');
    await closed(page);
  });

  test(`Add a tool keeps Tab inside and shields workspace navigation at ${width}px`, async ({ page }) => {
    await openEditor(page, width);
    await tabCycle(page);
    await page.locator('[data-action="cancel-tool"]').click();
    await closed(page);
    await page.locator(opener).click();
    await expect(page.locator('.tool-modal')).toBeVisible();
    // Use the exposed margin on the phone too. The same point would open Job without the backdrop.
    const job = page.locator('[data-region="rail"] [data-view="job"]');
    const point = await job.evaluate(el => {
      const r = el.getBoundingClientRect();
      const x = r.left + 2, y = r.top + r.height / 2;
      return { x, y, backdrop: document.elementFromPoint(x, y)?.matches('.tool-modal-wrap') };
    });
    expect(point.backdrop).toBe(true);
    await page.mouse.click(point.x, point.y);
    await closed(page);
    await expect(page.locator('#library-tab-tools')).toHaveAttribute('aria-selected', 'true');
  });
}
