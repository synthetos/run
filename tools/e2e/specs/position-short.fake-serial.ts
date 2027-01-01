import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, session, start, zigzag } from './jobFlow.ts';
import { selectRotaryProfile } from './rotaryProfile.ts';

async function shot(page: Page, name: string) {
  const dir = process.env['SHORT_PROOF'];
  if (dir) await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' });
}

async function inspect(panel: Locator) {
  return panel.evaluate((el) => {
    const targets = Array.from(el.querySelectorAll('button,input')).filter(
      (b) => b.getBoundingClientRect().height > 0,
    );
    const near: string[] = [];
    for (const [i, a] of targets.entries()) {
      const x = a.getBoundingClientRect();
      for (const b of targets.slice(i + 1)) {
        const y = b.getBoundingClientRect();
        const d = Math.hypot(x.x + x.width / 2 - y.x - y.width / 2, x.y + x.height / 2 - y.y - y.height / 2);
        if (d < 24) near.push([a.textContent, b.textContent, d.toFixed(1)].join('/'));
      }
    }
    const clips = Array.from(el.querySelectorAll('[data-position=work],[data-position=machine],.seg button'))
      .filter((n) => n.scrollWidth > n.clientWidth + 1)
      .map((n) => n.textContent);
    return { near, clips, x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight };
  });
}

async function checkSpeed(panel: Locator, simple: boolean) {
  const speed = panel.locator(simple ? '.spindle-speed input' : '.jog-feed input[data-machine-control=jog]');
  await speed.fill('12345');
  await expect(speed).toHaveValue('12345');
  if (!simple) await expect(speed).toHaveAttribute('aria-invalid', 'true');
  const measured = await speed.evaluate((input: HTMLInputElement) => {
    const rect = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = style.fontSize + ' ' + style.fontFamily;
    return {
      width: rect.width,
      spare:
        input.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        context.measureText(input.value).width,
    };
  });
  expect.soft(measured.width).toBe(simple ? 58 : 57);
  expect.soft(measured.spare).toBeGreaterThanOrEqual(1);
}

async function longMessage(panel: Locator) {
  // Exercise wrapping independently of the machine state that produces each message.
  await panel.locator('.sec-position').evaluate((card) => {
    const p = document.createElement('p');
    p.className = 'motion-note';
    p.textContent = 'Select G55 first. Position not verified.';
    card.append(p);
  });
  const message = panel.getByText('Select G55 first. Position not verified.');
  await message.scrollIntoViewIfNeeded();
  await expect(message).toBeInViewport({ ratio: 1 });
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

for (const axes of [3, 4])
  for (const level of ['simple', 'advanced']) {
    test('Short Position ' + axes + ' axes ' + level, async ({ page }) => {
      if (axes === 4) await selectRotaryProfile(page);
      const worker = await connect(page, { eeprom: { __layout: 10003, aam: axes === 4 ? 3 : 0 } });
      await open(page, zigzag(100));
      await page.setViewportSize({ width: 1280, height: 700 });
      await page.locator('[data-action=ui-level-' + level + ']').click();
      const panel = page.locator('.run-inspector');
      await expect(panel.locator('[data-position-axis]')).toHaveCount(axes);
      await worker.evaluate(() => {
        const fake = (
          globalThis as unknown as {
            __RUN_FAKE_SERIAL__: {
              ports: { endpoint: { device: { setMachinePosition(p: Record<string, number>): void } } }[];
            };
          }
        ).__RUN_FAKE_SERIAL__;
        fake.ports.at(-1)!.endpoint.device.setMachinePosition({ x: -1234.567 });
      });
      const simple = level === 'simple';
      await expect(panel.locator('[data-position=work]').first()).toHaveText('−1234.567');
      if (!simple) await expect(panel.locator('[data-position=machine]').first()).toHaveText('−1234.567');
      await page.evaluate(() => document.fonts.ready);
      for (const unit of ['mm', 'in']) {
        const button = panel
          .getByRole('group', { name: 'Step units' })
          .getByRole('button', { name: unit, exact: true });
        await button.click();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(button).toBeFocused();
        const fit = await inspect(panel);
        const widths = await panel.locator('.jog .seg button:visible').evaluateAll(nodes =>
          nodes.map(n => n.getBoundingClientRect().width),
        );
        expect.soft(Math.min(...widths)).toBeGreaterThanOrEqual(24);
        expect.soft(fit, unit).toMatchObject({ x: 0, near: [], clips: [] });
        expect.soft(fit.y, unit).toBeLessThanOrEqual(axes === 3 ? 0 : 28);
        await shot(page, level + '-' + axes + '-' + unit);
      }
      await checkSpeed(panel, simple);
      await longMessage(panel);
      if (!simple) {
        const reason = panel.getByText('Jog speed must be 10 to 5000 mm/min.', { exact: true });
        await reason.scrollIntoViewIfNeeded();
        await expect(reason).toBeInViewport({ ratio: 1 });
      }
      await shot(page, level + '-' + axes + '-long');
    });
  }

test('Short Position keeps inch work and metric machine values visible', async ({ page }) => {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, 'G21 G90\nG20\nG1 X0.5 F10\nM30\n', 'inches.nc');
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0).toBeGreaterThanOrEqual(3);
  const panel = page.locator('.run-inspector');
  for (const label of ['Work, in', 'Machine, mm'])
    await expect(panel.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
  expect(await inspect(panel)).toMatchObject({ x: 0, clips: [] });
  await shot(page, 'inch-work');
});

test('Four axes fit Home and Offsets and keep Simple spindle Off steady', async ({ page }) => {
  await selectRotaryProfile(page);
  await connect(page, { eeprom: { __layout: 10003, aam: 3 } });
  await open(page, zigzag(100, [], ['M3 S8000']));
  await page.setViewportSize({ width: 1280, height: 700 });
  const panel = page.locator('.run-inspector');
  await page.locator('[data-action=ui-level-advanced]').click();
  for (const name of ['Home', 'Offsets']) {
    await panel.getByRole('tab', { name }).click();
    await shot(page, name);
    expect.soft((await inspect(panel)).y).toBe(0);
  }
  await page.locator('[data-action=ui-level-simple]').click();
  const off = panel.locator('[data-output-off]').first();
  const sizes = async () => {
    const boxes = [];
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      boxes.push(await off.boundingBox());
    }
    return boxes;
  };
  const before = await sizes();
  await start(page);
  await expect(page.locator('[data-job=status]')).toBeVisible();
  await shot(page, 'live');
  expect.soft(await sizes()).toEqual(before);
  for (const width of [1280, 1051]) {
    await page.setViewportSize({ width, height: 700 });
    expect.soft((await inspect(panel)).y, 'four live axes at '+width).toBe(0);
  }
});
