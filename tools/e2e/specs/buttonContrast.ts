import type { Locator } from '@playwright/test';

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
export async function buttonContrast(button: Locator): Promise<{ ratio: number; detail: string }> {
  const read = await button.evaluate((el) => {
    const layers: string[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) layers.push(getComputedStyle(e).backgroundColor);
    return { text: getComputedStyle(el).color, layers };
  });
  const back = read.layers.reverse().map(parse).reduce<Rgba>((under, layer) => over(layer, under), [255, 255, 255, 1]);
  const a = luminance(over(parse(read.text), back));
  const b = luminance(back);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return { ratio, detail: `${read.text} on ${read.layers.at(-1)} = ${ratio.toFixed(2)}:1` };
}
