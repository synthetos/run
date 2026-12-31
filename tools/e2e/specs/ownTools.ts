/**
 * Six tools of the person's own, T1 to T6 (owner, 2026-12-31: a new library is empty, and Run's samples never show in
 * My tools). They have the samples' shapes and names; the note makes them the person's. Call it before the page opens.
 * What the page saves itself is kept on a reload.
 */
import type { Page } from '@playwright/test';
import type { CloudRecord } from '../../../packages/contracts/src/records.ts';
import { SEED_TOOLS } from '../../../apps/web/src/workspace/librarySeed.ts';

const OWN = SEED_TOOLS.map((entry) => ({ ...entry, tool: { ...entry.tool, notes: 'On my rack' } }));

export async function ownTools(page: Page): Promise<void> {
  await page.addInitScript((value) => {
    if (localStorage.getItem('run.ws.tools.v2') === null) localStorage.setItem('run.ws.tools.v2', JSON.stringify({ v: 1, value }));
  }, OWN);
}

/** Signed-in pages replace the local table with the account's records. */
export function ownToolRecords(): CloudRecord[] {
  return OWN.map(({ tool, number }) => ({
    kind: 'tool', id: tool.id, rev: 1, archivedAt: null, sha256: 'a'.repeat(64),
    content: { ...tool, firmwareSlot: { t: number, lengthOffset: 0 } },
  }));
}
