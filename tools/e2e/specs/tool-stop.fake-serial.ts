import type { Worker } from '@playwright/test';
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

for (const width of [1280, 390]) {
  for (const action of ['Pause', 'Stop job']) {
    test(`Add a tool leaves ${action} clickable at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      const worker = await machineWorker(page);
      await connect(worker);
      await page.locator('[data-region="rail"] [data-view="library"]').click();
      await page.locator('#library-tab-tools').click();
      await page.locator('[data-action="add-tool"]').click();
      await expect(page.locator('.tool-modal h2')).toHaveText('Add a tool');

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
}
