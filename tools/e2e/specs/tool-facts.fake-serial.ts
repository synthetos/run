import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

for (const level of ['simple','advanced']) {
  test('the second change names T2 and keeps the stop buttons still in '+level, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({width:1280,height:700});
    const worker = await connect(page);
    await page.locator('[data-action=ui-level-'+level+']').click();
    await open(page, zigzag(20,['T2 M6','G1 X1 F800'],['T1 M6']));
    await start(page);
    const card = page.locator('[data-job=tool-change]');
    await expect(card.locator('[data-job=tool-next]')).toContainText('T1');
    await page.locator('[data-action=tool-resume]:visible').click();
    await page.locator('[data-safety=C34] [data-action=motion-confirm]').click();
    await expect.poll(() => phase(worker)).toBe('running');
    const buttons = page.locator('.job-work-panel > .job-step-actions :is([data-machine-control=job-pause],[data-machine-control=job-stop])');
    const positions = () => buttons.evaluateAll(els => els.map(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return [x,y,width,height];
    }));
    const before = await positions();
    expect(before).toHaveLength(2);
    const name = card.locator('[data-job=tool-next] button');
    await expect(name).toContainText('T2', {timeout:30_000});
    await expect(card.locator('[data-safety=W37]')).toBeInViewport({ratio:1});
    await expect(card.locator('[data-job=tool-moved]')).toBeHidden();
    await name.hover();
    await expect(card.locator('[data-job=tool-moved]')).toBeVisible();
    await expect(card.locator('[data-job=line]')).toHaveText(level === 'simple' ? 'Tool change at line 24' : '24: T2 M6');
    expect(await positions()).toEqual(before);
  });
}
