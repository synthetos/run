import type { Page, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

export const TABS = ['overview', 'motors', 'axes', 'inputs', 'io', 'settings', 'firmware', 'backups'] as const;
export const READ_ONLY = { build: { fb: 449.01, fv: 0.97, hv: 8, layout: 10002 } };

export async function connect(page: Page, board?: Record<string, unknown>): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  if (board !== undefined) {
    await worker.evaluate((o) => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
      scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
      scope.__RUN_FAKE_SERIAL__.next = o;
    }, board);
  }
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => { const s = await session(worker); return s.reports.phase === 'done' || s.overlays.includes('READ_ONLY'); }, { timeout: 10_000 }).toBe(true);
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await expect(page.locator('[data-screen="board"]')).toBeVisible();
  return worker;
}

export async function useMesh(page:Page) {
  await page.addInitScript(()=>{
    const original=WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter=function(key:number) {
      if(key===this.RENDERER||key===0x9246) return 'Test GPU';
      return original.call(this,key);
    };
  });
}

export const SIMPLE_TABS = ['setup','firmware','backups'] as const;

/** Exercise the table-only visit without changing the saved Simple level. */
export async function visitSettings(page:Page) {
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('[data-screen=library] [data-tab=settings]').click();
  await page.locator('[data-action=machine-review-settings]').click();
  await expect(page.locator('#board-pane-settings')).toBeVisible();
}
