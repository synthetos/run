import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, phase, start } from './jobFlow.ts';

const text = 'G90\nG0 X0 Y0 Z0\nG1 X0.5 Y0.3 F12\nM30\n';

async function load(page: Page, source: string) {
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'size.nc', mimeType: 'text/plain', buffer: Buffer.from(source),
  });
  await expect(page.locator('[data-preview=file-name]')).toHaveText('size.nc');
}

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

test('dismissing the comparison leaves the choice open, then the board runs the inch file', async ({ page }) => {
  const worker = await connect(page);
  await load(page, text);
  const dialog = page.getByRole('dialog', {name: 'This looks like inches'});
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-action=job-step-next]')).toBeDisabled();
  expect(await phase(worker)).toBeUndefined();
  await page.getByRole('button', {name:'Use inches'}).click();
  await expect(page.locator('.unit-size')).toContainText('0.5 × 0.3 in');
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-ready-item=file]')).toHaveAttribute('data-mark','done');
  const from = (await writes(worker)).length;
  await start(page);
  await expect.poll(() => phase(worker), {timeout: 15000}).toBe('done');
  const sent = (await writes(worker)).slice(from).join('');
  expect(sent).toMatch(/G20\s*\n[\s\S]*F12 G1[\s\S]*G1 X0\.5 Y0\.3/);
});

test('Change rechecks from the original bytes and explicit files never ask', async ({ page }) => {
  await connect(page);
  await load(page,text);
  await page.getByRole('button',{name:'Keep mm'}).click();
  const size = page.locator('.unit-size');
  await expect(size).toContainText('0.5 × 0.3 mm');
  for (const unit of ['in','mm']) {
    await size.getByRole('button',{name:'Change'}).click();
    await expect(size).toContainText('0.5 × 0.3 '+unit);
  }
  await load(page, 'G21\n'+text);
  await expect(page.locator('.unit-size,.unit-modal')).toHaveCount(0);
  await load(page,text.replace('F12','F550'));
  await expect(size).toContainText('0.5 × 0.3 mm');
  await expect(page.locator('.unit-modal')).toHaveCount(0);
});
