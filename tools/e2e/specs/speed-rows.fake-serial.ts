/**
 * Bench 201 (P1-6): the rows that name the spindle speed say what the board will run at beside what the file asks
 * for, and an override the board still holds. The longer text must fit its row on a small laptop, with every number
 * whole.
 */
import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { open, session, zigzag } from './jobFlow.ts';
import { expectFullView, pageSize } from './layoutEvidence.ts';
import { machineWorker } from './machineWorker.ts';
import { ownTools } from './ownTools.ts';
import { openPoweredBoard } from './poweredBoard.ts';

/** How the text sits in its row: nothing cut at the side, and the lines each number takes. */
function fit(el: HTMLElement | SVGElement) {
  const panel = el.closest('.job-panel-scroll') as HTMLElement;
  const box = el.getBoundingClientRect(), edge = panel.getBoundingClientRect();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const numbers: { text: string; lines: number }[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node.textContent ?? '').matchAll(/\d[\d\s]*\d|\d/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      numbers.push({ text: match[0].replace(/\s/g, ' '), lines: new Set([...range.getClientRects()].map(r => Math.round(r.top))).size });
    }
  }
  return {
    spareRight: edge.right - box.right,
    cut: el.scrollWidth > el.clientWidth && getComputedStyle(el).display !== 'inline',
    sideways: panel.scrollWidth > panel.clientWidth,
    numbers,
  };
}

async function expectWhole(row: Locator, numbers: readonly string[]): Promise<void> {
  const seen = await row.evaluate(fit);
  const evidence = JSON.stringify(seen);
  expect(seen.spareRight, evidence).toBeGreaterThanOrEqual(8);
  expect(seen, evidence).toMatchObject({ cut: false, sideways: false });
  expect(seen.numbers, evidence).toEqual(numbers.map(text => ({ text, lines: 1 })));
}

test('the longer speed text fits its rows at 1280 x 720, every number whole', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await ownTools(page);
  const worker = await machineWorker(page);
  await openPoweredBoard(worker, ['{"rt":{"sso":1.1}}'], {
    build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 },
    eeprom: { __layout: 10003, p1csl: 1000, p1csh: 2000, p1wsl: 1000, p1wsh: 2000 },
  });
  await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toBe('IDLE_UNHOMED');
  await open(page, zigzag(10, ['M5'], ['T1 M6', 'M3 S16000']));
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await page.locator('[data-job-step="check"]').click();
    const check = page.locator('[data-check="tools"] .check-tool span:last-child');
    await expect(check).toHaveText('2 000 rpm (file asks 16 000)', { timeout: 15_000 });
    await check.scrollIntoViewIfNeeded();
    await expectWhole(check, ['2 000', '16 000']);

    await page.locator('[data-job-step="run"]').click();
    const spindle = page.locator('[data-ready-summary="spindle"]');
    await expect(spindle).toHaveText('Run turns it on. 2 000 rpm (file asks 16 000). 110 % override still set.');
    await spindle.scrollIntoViewIfNeeded();
    await expectWhole(spindle, ['2 000', '16 000', '110']);
    await expectFullView(page.locator('[data-action="start-job"]'));
    const size = await pageSize(page);
    expect(size.scrollHeight, JSON.stringify(size)).toBeLessThanOrEqual(size.innerHeight);
  }
});
