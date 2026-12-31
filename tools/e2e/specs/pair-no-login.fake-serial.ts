import { test, expect } from './fixtures.ts';
import { fakeRecords, setupRecord } from './accountRecords.ts';
import { connect } from './jobFlow.ts';
import { localPairing } from './pairingRoute.ts';

test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
for (const width of [1280, 390]) {
  test('a phone supplies the number and leaves both stops uncovered at ' + width, async ({ page, context, baseURL }) => {
    await localPairing(context, baseURL, true);
    await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
    await connect(page);
    await page.setViewportSize({width, height:width === 390 ? 844 : 800});
    const strip = page.locator('[data-region="machine-strip"]');
    const stops = [strip.locator('[data-safety="W2"]'), strip.locator('[data-action="stop-job"]')];
    const boxes = () => Promise.all(stops.map(stop => stop.boundingBox()));
    const open = page.getByRole('button', { name:'Pair a phone', exact:true });
    const panel = page.locator('.pendant-panel');
    const field = panel.getByRole('textbox');
    const submit = panel.getByRole('button', { name:'Pair phone', exact:true });
    await expect(open).toBeVisible();
    const before = await boxes();
    await open.click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused({timeout:1500});
    async function fits() {
      const rect = (await panel.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width);
      expect(await boxes()).toEqual(before);
      for (const stop of stops) {
        const button = (await stop.boundingBox())!;
        expect(rect.y).toBeGreaterThanOrEqual(button.y + button.height);
        expect(await stop.evaluate(s => {
          const r = s.getBoundingClientRect();
          return s.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
        })).toBe(true);
      }
    }
    await fits();
    await expect(panel).not.toContainText('012345');
    await expect(panel.locator('.pair-who svg rect[fill="var(--blue)"]')).toHaveCount(6);
    await expect(panel.locator('.pair-who b')).toHaveCSS('font-size','26px');
    await field.fill('01234');
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveCSS('opacity','0.45');
    for (const left of ['2 tries left','1 try left']) {
      await field.fill('333333');
      await submit.click();
      await expect(panel.getByText(left)).toBeVisible();
      await expect(field).toHaveValue('');
      await expect(field).toBeFocused({timeout:1500});
      await fits();
    }
    await field.fill('012345');
    await expect(submit).toHaveCSS('opacity','1');
    await submit.click();
    await expect(panel.getByText('Paired with Pixel 5')).toBeVisible();
    await fits();
  });
}
