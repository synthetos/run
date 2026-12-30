import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

for (const connected of [false, true]) test('no text across the empty viewer, connected=' + connected, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  if (connected) {
    await request(worker, { v: 3, kind: 'open', port: PORT });
    await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  }
  for (const level of ['simple', 'advanced']) {
    await page.locator('[data-action=ui-level-' + level + ']').click();
    for (const step of ['file', 'stock', 'zero', 'check', 'run']) {
      const button = page.locator('[data-job-step=' + step + ']');
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'step');
      const viewer = page.locator('.job-view .viewer');
      await expect(viewer).toBeVisible();
      await expect(viewer.locator('.viewer-file-prompt')).toHaveCount(0);
      expect(await viewer.evaluate(el => {
        const box = el.getBoundingClientRect();
        const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const hits = [];
        while (nodes.nextNode()) {
          const line = nodes.currentNode.textContent?.trim();
          if (!line || !nodes.currentNode.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          range.selectNodeContents(nodes.currentNode);
          for (const r of range.getClientRects()) {
            if (r.right > box.x + box.width * .35 && r.left < box.x + box.width * .65 &&
              r.bottom > box.y + box.height * .4 && r.top < box.y + box.height * .6) hits.push(line);
          }
        }
        return hits;
      })).toEqual([]);
    }
  }
});
