import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';

async function phone(page: Page) {
  await connect(page, { eeprom: { __layout: 10003, xjm: 0, xsx: 2 } });
  await page.setViewportSize({ width: 390, height: 844 });
}

async function clear(item: Locator) {
  await expect(item).toBeVisible();
  await item.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect.poll(() => item.evaluate(el => {
    const b = el.getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1
      && el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })).toBe(true);
}

for (const kind of ['terminal', 'preview']) {
  test(`phone ${kind} explanation wraps`, async ({ page }) => {
    await phone(page);
    await page.locator('[data-region=rail] [data-view=job]').first().click();
    await page.locator('[data-job-step=run]').click();
    if (kind === 'terminal') {
      await page.locator('#dock-tab-terminal').click();
      await clear(page.locator('[data-terminal=hint]'));
    } else {
      await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
        name: 'slot.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n'),
      });
      // A note in the Notes tab, never text over the picture (Preview3D.tsx).
      await page.locator('#dock-tab-notes').click();
      const note = page.locator('[data-note=light]');
      await expect(note).toContainText('Light preview:');
      await clear(note.locator('.note-line'));
      await clear(note.locator('[data-action=note-dismiss]'));
    }
  });
}

test('phone Board tab strip fits', async ({ page }) => {
  await phone(page);
  await clear(page.locator('.board-tabs [role=tablist]'));
  await clear(page.locator('[data-board-tab=backups]'));
});

test('phone Axes tabs fit', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=axes]').click();
  await clear(page.locator('[data-subtab=other]'));
  await clear(page.locator('#board-pane-axes [role=tablist]').first());
});

test('phone motor power management fits', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=motors]').click();
  for (const id of [1, 2, 3, 4]) {
    await page.locator('[data-subtab="' + id + '"]').click();
    await expect.poll(() => page.locator('[data-screen=board]').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const power = page.locator('[data-setting-control="' + id + 'pm"] select');
    await clear(power);
    expect(await power.evaluate((el: HTMLSelectElement) => {
      const style = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = style.font;
      const available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return ctx.measureText(el.selectedOptions[0]!.text).width <= available;
    })).toBe(true);
  }
});

async function oneLine(group: Locator, count: number) {
  await clear(group);
  const choices = group.locator('.segment');
  await expect(choices).toHaveCount(count);
  for (const choice of await choices.all()) await clear(choice);
  expect(await group.evaluate(el => {
    const box = el.getBoundingClientRect();
    const buttons = Array.from(el.querySelectorAll('.segment'), item => item.getBoundingClientRect());
    return buttons.every(b => b.top === buttons[0]?.top && b.left >= box.left && b.right <= box.right);
  })).toBe(true);
}

test('phone switches show Probe without horizontal scrolling', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=inputs]').click();
  await clear(page.locator('.inputs-table'));
  const groups = page.locator('.inputs-table .segmented');
  await expect(groups).toHaveCount(8);
  for (const group of await groups.all()) {
    await clear(group.getByText('Probe', { exact: true }));
    await oneLine(group, 5);
  }
});

test('phone output polarity fits', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=io]').click();
  await expect.poll(() => page.locator('[data-screen=board]').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await clear(page.getByText('Clockwise when high', { exact: true }));
  for (const group of await page.locator('.outputs-table .segmented').all()) await oneLine(group, 2);
});

test('phone Library advanced settings fit', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-region=rail] [data-view=library]').first().click();
  await page.locator('#mach-tab-settings').click();
  await page.getByText('All board settings', { exact: true }).first().click();
  await clear(page.locator('.machine-settings-table'));
  const table = page.locator('.machine-settings-table');
  await clear(table.getByText('Millimetres (G21)', { exact: true }));
  if (await table.getByText('Incremental (G91)', { exact: true }).count() === 0) {
    await table.locator('[data-action=settings-page-next]').click();
  }
  await clear(table.getByText('Incremental (G91)', { exact: true }));
});

test('phone material editor tabs fit', async ({ page }) => {
  await phone(page);
  await page.locator('[data-region=rail] [data-view=library]').first().click();
  await page.locator('#library-tab-materials').click();
  await page.locator('[data-action=new-material]').click();
  await clear(page.locator('[data-region=material-form] [role=tablist]'));
  await clear(page.locator('#mform-tab-stock'));
});
