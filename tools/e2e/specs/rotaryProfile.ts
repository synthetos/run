import type { Page } from '@playwright/test';

/** Seed only the browser library. The page and worker must agree on the connected board. */
export async function selectRotaryProfile(page: Page, boardId = 'SIM-EN-0001'): Promise<void> {
  await page.addInitScript(id => {
    const profile = {
      id: 'router-a', name: 'Rotary router', templateId: 'custom', drive: 'any',
      travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-12-30T00:00:00.000Z',
      boardId: id, axes: { a: { travelPerRev: 360 } },
    };
    localStorage.setItem('run.ws.machines', JSON.stringify({ v: 1, value: [profile] }));
    localStorage.setItem('run.ws.machine-selected', JSON.stringify({ v: 1, value: profile.id }));
  }, boardId);
}
