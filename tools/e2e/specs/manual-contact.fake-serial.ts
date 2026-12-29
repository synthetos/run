import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { readonly kind: string; readonly data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): readonly Entry[] } } };
    const port = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__.ports.at(-1);
    if (port === undefined) throw new Error('Missing fake serial port');
    return port.endpoint.transcript.entries()
      .filter(e => e.kind === 'host-write')
      .map(e => String.fromCharCode(...e.data));
  });
}

async function jog(page: Page): Promise<Worker> {
  await stubAccount(page, { canConnect: true, subject: 'usr_member' });
  await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
  const worker = await connect(page);
  await page.locator('[data-region=rail] [data-view=job]').first().click();
  await page.locator('[data-action=ui-level-advanced]').first().click();
  await page.locator('[data-tab=jog]').first().click();
  return worker;
}

for (const width of [390, 820]) {
  test(`a second touch stops the held jog at ${width}px`, async ({ page }) => {
    const worker = await jog(page);
    await page.setViewportSize({ width, height: 844 });
    await page.locator('.sec-jog [aria-label="Step size"] button').filter({ hasText: /^Hold$/ }).click();
    const x = page.getByRole('button', { name: 'X+', exact: true }).first();
    await x.scrollIntoViewIfNeeded();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 3 });
    const a = await x.evaluate(el => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    });
    const pieces = async () => (await writes(worker)).filter(line => line.includes('G91 G1')).length;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    await expect.poll(pieces).toBeGreaterThan(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a, { x: 15, y: 180, id: 2 }] });
    await expect.poll(() => writes(worker)).toContain('!');
    const stopped = await pieces();
    await page.waitForTimeout(650);
    expect(await pieces()).toBe(stopped);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  });
}

test('a second jog key stops Hold until both keys are up', async ({ page }) => {
  const worker = await jog(page);
  await page.locator('.sec-jog [aria-label="Step size"] button').filter({ hasText: /^Hold$/ }).click();
  await page.locator('[data-jog=panel]').focus();
  await page.keyboard.down('ArrowRight');
  await expect.poll(() => stepped(worker)).toBe(true);
  await page.keyboard.down('ArrowUp');
  await expect.poll(() => writes(worker)).toContain('%');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('PageUp');
  await page.keyboard.up('ArrowUp');
  const lines = await writes(worker);
  expect(lines.slice(lines.indexOf('!')).some(line => line.includes('G91 G1'))).toBe(false);
});

test('releasing the initiating button ends a jog while the other button is still down', async ({ page }) => {
  const worker = await jog(page);
  await page.locator('.sec-jog [aria-label="Step size"] button').filter({ hasText: /^Hold$/ }).click();
  await page.getByRole('button', { name: 'X+', exact: true }).hover();
  await page.mouse.down();
  await expect.poll(() => stepped(worker)).toBe(true);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'left' });
  await expect.poll(() => writes(worker)).toContain('%');
  await page.waitForTimeout(650);
  const lines = await writes(worker);
  expect(lines.slice(lines.indexOf('!')).filter(line => line.includes('G91 G1'))).toEqual([]);
  await page.mouse.up({ button: 'right' });
});

test('auxiliary buttons cannot jog or open a motion confirmation', async ({ page }) => {
  const worker = await jog(page);
  const from = (await writes(worker)).length;
  for (const button of ['middle', 'right'] as const) {
    for (const name of ['X+', 'Go to X zero']) {
      await page.getByRole('button', { name, exact: true }).first().click({ button });
    }
    await page.locator('[data-action=probe-open]').click({ button });
    await expect(page.locator('[data-action=probe-touch], [data-safety=C25]')).toHaveCount(0);
    await page.locator('[data-tab=spindle]').click();
    await page.getByRole('button', { name: 'CW', exact: true }).click({ button });
    await expect(page.locator('[data-safety=C24]')).toHaveCount(0);
    await page.locator('[data-tab=jog]').click();
  }
  expect((await writes(worker)).slice(from).filter(line => /^G|^M/.test(line))).toEqual([]);
});

function controls(page: Page) {
  return page.locator('[data-machine-control], [data-action=probe-open], [data-action=probe-lift]').evaluateAll(nodes => nodes.map(n => [n.getAttribute('aria-label'), n.matches(':disabled')]));
}
async function stepped(worker: Worker) {
  return (await writes(worker)).some(line => line.includes('G91 G1 X'));
}

test.describe('idle controls', () => {
  test.use({ hasTouch: true });

  for (const input of ['mouse', 'touch', 'keyboard'] as const) {
    test(`idle position and Probe stay usable on the first ${input} action`, async ({ page }) => {
      await page.clock.install();
      const worker = await jog(page);
      const press = async (button: ReturnType<Page['locator']>) => {
        if (input === 'keyboard') await button.press('Enter');
        else if (input === 'touch') await button.tap();
        else await button.click();
      };
      const step = page.getByRole('button', { name: 'X+', exact: true }).first();
      const go = page.getByRole('button', { name: 'Go to X zero', exact: true }).first();
      const probe = page.locator('[data-action=probe-open]');
      await expect(step).toBeEnabled();
      const before = await controls(page);
      await page.locator('[data-jog=panel]').focus();
      await page.clock.fastForward(60_000);
      await expect(page.locator('[data-position=freshness]')).toHaveClass(/lag-fresh/);
      expect(await controls(page)).toEqual(before);
      if (input === 'keyboard') await page.keyboard.press('ArrowRight');
      else await press(step);
      await expect.poll(() => stepped(worker)).toBe(true);
      await expect(go).toBeEnabled();
      await page.clock.fastForward(30_000);
      await press(go);
      await expect(page.locator('[data-safety=C25]')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.clock.fastForward(30_000);
      await press(probe);
      await page.locator('[data-region=position] input').first().fill('1.5');
      await page.locator('[data-action=probe-spindle]').check();
      await press(page.locator('[data-action=probe-touch]'));
      const card = page.locator('[data-probe-step=touch]');
      await expect(card).toBeVisible();
      const locked = await controls(page);
      await page.clock.fastForward(60_000);
      await expect(card).toBeVisible();
      await expect(page.locator('[data-position=freshness]')).toHaveClass(/lag-fresh/);
      expect(await controls(page)).toEqual(locked);
    });
  }
});
test('modifier chords cannot start a jog and a modifier ends a held jog before keyup', async ({ page }) => {
  const worker = await jog(page);
  await page.locator('[data-jog=panel]').focus();
  const from = (await writes(worker)).length;
  for (const key of ['Control', 'Alt', 'Shift', 'Meta']) await page.keyboard.press(key + '+ArrowRight');
  await page.locator('.sec-jog [aria-label="Step size"] button').filter({ hasText: /^Hold$/ }).click();
  expect((await writes(worker)).slice(from).filter(line => line.includes('G91 G1'))).toEqual([]);
  await page.locator('[data-jog=panel]').focus();
  await page.keyboard.down('ArrowRight');
  await expect.poll(() => stepped(worker)).toBe(true);
  await page.keyboard.down('Meta');
  await expect.poll(() => writes(worker)).toContain('!');
  await page.keyboard.up('Meta');
  await page.waitForTimeout(650);
  const lines = await writes(worker);
  expect(lines.slice(lines.indexOf('!')).filter(line => line.includes('G91 G1'))).toEqual([]);
  await page.keyboard.up('ArrowRight');
});

test('context menu is suppressed on motion controls, including Ctrl-click', async ({ page }) => {
  const worker = await jog(page);
  const from = (await writes(worker)).length;
  for (const name of ['X+', 'Go to X zero']) {
    const button = page.getByRole('button', { name, exact: true }).first();
    expect(await button.evaluate(b => b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(false);
    await button.click({ modifiers: ['Control'] });
    await expect(page.locator('[data-safety=C25]')).toHaveCount(0);
  }
  expect((await writes(worker)).slice(from).filter(line => /^G|^M/.test(line))).toEqual([]);
});

test('ArrowRight immediately after choosing Hold keeps jogging until keyup', async ({ page }) => {
  const worker = await jog(page);
  const hold = page.locator('.sec-jog [aria-label="Step size"] button').filter({ hasText: /^Hold$/ });
  await hold.click();
  await expect(hold).toBeFocused();
  const start = (await writes(worker)).length;
  await page.keyboard.down('ArrowRight');
  try {
    await expect.poll(async () => (await writes(worker)).slice(start).filter(line => line.includes('G91 G1 X')).length).toBeGreaterThan(1);
    expect((await writes(worker)).slice(start)).not.toContain('!');
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await expect.poll(async () => (await writes(worker)).slice(start)).toContain('!');
});
