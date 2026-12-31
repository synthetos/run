/**
 * Filled buttons keep readable text while hovered, in both themes (WCAG AA, 4.5:1). The workspace's plain button
 * hover once outranked the filled `.button` rule, so Connect showed pale text on a pale field (1.05:1).
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

type Rgba = readonly [number, number, number, number];

function parse(colour: string): Rgba {
  const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/.exec(colour);
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
  const rgb = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(colour);
  if (!rgb) throw new Error(`Unexpected colour ${colour}`);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
}

/** `top` laid over `under` by its alpha. */
function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}

function luminance([r, g, b]: Rgba): number {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
}

/** The text colour against everything painted behind it, from the page down to the button. */
async function contrast(button: Locator): Promise<{ ratio: number; detail: string }> {
  const read = await button.evaluate((el) => {
    const layers: string[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) layers.push(getComputedStyle(e).backgroundColor);
    return { hovered: el.matches(':hover'), text: getComputedStyle(el).color, layers };
  });
  expect(read.hovered, 'the pointer is over the button').toBe(true);
  const back = read.layers.reverse().map(parse).reduce<Rgba>((under, layer) => over(layer, under), [255, 255, 255, 1]);
  const a = luminance(over(parse(read.text), back));
  const b = luminance(back);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return { ratio, detail: `${read.text} on ${read.layers.at(-1)} = ${ratio.toFixed(2)}:1` };
}

/**
 * The theme both ways a person gets it (system setting and the toggle). Reduced motion turns the colour transitions
 * off (workspace.css), so a hover is read at its final colours.
 */
async function open(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  await ready(page);
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
}

/** Each filled look the workspace gives a button, inside the workspace's own <main>. */
const FILLED = ['button', 'primary', 'danger', 'small primary', 'small danger'];

for (const theme of ['light', 'dark'] as const) {
  test(`Connect keeps readable text on hover in ${theme}`, async ({ page }) => {
    await open(page, theme);
    const connect = page.locator('[data-region="strip-connection"] [data-action="connect"]');
    await expect(connect).toBeEnabled();
    await connect.hover();
    const { ratio, detail } = await contrast(connect);
    expect(ratio, detail).toBeGreaterThanOrEqual(4.5);
  });

  test(`every filled button keeps readable text on hover in ${theme}`, async ({ page }) => {
    await open(page, theme);
    await page.locator('main').evaluate((main, classes) => {
      const box = document.createElement('div');
      box.setAttribute('data-hover-sample', '');
      // Style properties, not a style attribute: the page's CSP refuses inline styles.
      Object.assign(box.style, { position: 'fixed', left: '8px', bottom: '8px', zIndex: '2147483647', display: 'flex', gap: '8px' });
      for (const name of classes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = name;
        button.textContent = name;
        box.append(button);
      }
      main.append(box);
    }, FILLED);
    for (const name of FILLED) {
      const button = page.locator('[data-hover-sample] button').getByText(name, { exact: true });
      await button.hover();
      const { ratio, detail } = await contrast(button);
      expect.soft(ratio, `${name}: ${detail}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}
