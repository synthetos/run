/**
 * The machine strip from 651 to 999 px (2026-12-31), in the built app (fake-serial TEST build). There the readouts
 * take a second row, so every value is whole, Pause and Stop job keep their size and place in every state, and the
 * strip keeps one height while the spindle starts, a job runs, coolant comes on, the job pauses, an alarm comes and a
 * phone takes control (styles/strip-fit.css). At 650 and 1000 px nothing changed: the phone strip and the one-row
 * strip. With RUN_SCREENSHOTS_DIR set, each state is pictured.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { fakeRecords, setupRecord } from './accountRecords.ts';
import { localPairing } from './pairingRoute.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const STRIP = '[data-region="machine-strip"]';
const MIDDLE = [651, 760, 900, 999] as const;

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
interface Look { readonly height: number; readonly pause: Box; readonly stop: Box; readonly lost: readonly string[]; readonly spare: number; readonly right: number }

/**
 * The strip at one width: its height, the stops' boxes, each shown readout whose value is not whole in sight, the
 * room the first row has left (what the title has above its 120 px floor, plus the state text's width: the only parts
 * that give way), and how far the stops end from the window's right edge.
 */
async function look(page: Page, width: number, name: string): Promise<Look> {
  await page.setViewportSize({ width, height: 800 });
  const found = await page.locator(STRIP).evaluate(async (strip) => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = (e: Element): Box => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const frame = strip.getBoundingClientRect(), group = strip.querySelector('.readouts')?.getBoundingClientRect();
    const inside = (r: DOMRect, outer: DOMRect | undefined) => outer !== undefined && r.left >= outer.left - 0.5 && r.right <= outer.right + 0.5;
    const cut = (r: Element) => {
      const value = r.querySelector('.whole-value')!.getBoundingClientRect(), field = r.querySelector('strong')!.getBoundingClientRect();
      return value.width === 0 || value.top >= field.bottom || !inside(value, field) || !inside(field, group) || !inside(field, frame);
    };
    const lost = [...strip.querySelectorAll('.readout')].filter(r => r.getClientRects().length > 0 && cut(r))
      .map(r => r.querySelector('strong')!.getAttribute('data-readout') ?? '?');
    // A pause's words (W30) in place of the readouts: whole, none clamped away, inside the strip.
    // The words' own lines count, not only the band's box: a third line spilling out of the band must fail.
    const words = strip.querySelector(':scope > .state-band .band-text'), band = words?.parentElement?.getBoundingClientRect();
    const within = (r: DOMRect) => r.top >= frame.top - 0.5 && r.bottom <= frame.bottom + 0.5 && inside(r, frame);
    const lines = (w: Element) => { const range = document.createRange(); range.selectNodeContents(w); return range.getBoundingClientRect(); };
    const clamped = (w: Element, b: DOMRect) => w.scrollHeight > w.clientHeight + 1 || !within(b) || !within(w.getBoundingClientRect()) || !within(lines(w));
    if (words && band && clamped(words, band)) lost.push('pause words');
    // The state text and its pill: out of sight, or shown with room (no column of letters, no sliver of a pill).
    const shown = (e: Element | null) => e !== null && e.getClientRects().length > 0;
    for (const meta of strip.querySelectorAll(':scope > .state-meta[data-state="connected"]')) {
      const room = meta.getBoundingClientRect(), pill = meta.querySelector('.pill');
      if (shown(meta.querySelector('.meta-text')) && room.width < 99) lost.push('state text');
      if (shown(pill) && !inside(pill!.getBoundingClientRect(), room)) lost.push('pill');
    }
    const title = strip.querySelector('.state-title')!.getBoundingClientRect().width;
    const meta = [...strip.querySelectorAll(':scope > .state-meta')].filter(m => getComputedStyle(m).position !== 'absolute')
      .reduce((sum, m) => sum + m.getBoundingClientRect().width, 0);
    const stop = box(strip.querySelector('[data-action="stop-job"]')!);
    return { height: frame.height, pause: box(strip.querySelector('[data-safety="W2"]')!), stop, lost, spare: title - 120 + meta, right: innerWidth - stop.x - stop.w };
  });
  if (SHOTS !== undefined) await page.locator(STRIP).screenshot({ path: `${SHOTS}/${name}-${String(width)}.png` });
  return found;
}

async function looks(page: Page, name: string): Promise<Map<number, Look>> {
  const found = new Map<number, Look>();
  for (const width of MIDDLE) found.set(width, await look(page, width, name));
  return found;
}

/**
 * What the rules for 651 to 999 px change, read at 650 and 1000 px, where they must not apply: the phone strip wraps
 * with its own gap and padding (workspace.css); the one-row strip is 62 px; at both the readouts stay in the row.
 */
async function edges(page: Page): Promise<Record<string, string>> {
  const at = async (width: number) => {
    await page.setViewportSize({ width, height: 800 });
    return page.locator(STRIP).evaluate((strip) => {
      const s = getComputedStyle(strip), r = getComputedStyle(strip.querySelector('.readouts')!);
      return `${s.flexWrap} gap ${s.columnGap} pad ${s.paddingTop} ${s.paddingBottom} readouts ${r.position}` + (innerWidth > 650 ? ` ${s.height}` : '');
    });
  };
  return { 650: await at(650), 1000: await at(1000) };
}
const EDGES = { 650: 'wrap gap 10px pad 8px 10px readouts static', 1000: 'nowrap gap 10px pad 0px 0px readouts static 62px' };

/** Every value whole, and the stops and the strip's height the same as in `base`. */
function expectSteady(states: Map<string, Map<number, Look>>, base: string): void {
  for (const width of MIDDLE) {
    const first = states.get(base)!.get(width)!;
    for (const [name, at] of states) {
      const seen = at.get(width)!, detail = `${name} at ${String(width)} px ${JSON.stringify({ [base]: first, seen })}`;
      expect(seen.lost, `every value is whole: ${detail}`).toEqual([]);
      // Not pushed: Stop job ends at the strip's 14 px right padding, and the first row has room to spare.
      expect(Math.abs(seen.right - 14), `the stops end at the strip's edge: ${detail}`).toBeLessThanOrEqual(0.5);
      expect(seen.spare, `the first row has room to spare: ${detail}`).toBeGreaterThanOrEqual(8);
      for (const stop of ['pause', 'stop'] as const) {
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(seen[stop][k] - first[stop][k]), `${stop} keeps its ${k}: ${detail}`).toBeLessThanOrEqual(0.5);
      }
      expect(Math.abs(seen.height - first.height), `one strip height: ${detail}`).toBeLessThanOrEqual(0.5);
    }
  }
}

/** The phone control chip in its two states, as phoneIndicator.ts sets it on the real strip. */
async function phoneControl(page: Page, held: boolean): Promise<void> {
  await page.locator(`${STRIP} .pendant-chip`).evaluate((chip, on) => {
    chip.setAttribute('data-control', on ? 'held' : 'watch');
    chip.querySelector('span')!.textContent = on ? 'A phone has control.' : 'Phones';
  }, held);
}

test.describe('With phone pairing', () => {
  test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
  test('from 651 to 999 px a phone taking control moves nothing in the strip', async ({ page, context, baseURL }) => {
    await localPairing(context, baseURL);
    await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
    await connect(page);
    const states = new Map<string, Map<number, Look>>();
    await phoneControl(page, false);
    states.set('watch', await looks(page, 'phone-watch'));
    await phoneControl(page, true);
    states.set('held', await looks(page, 'phone-held'));
    expectSteady(states, 'watch');
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`from 651 to 999 px the strip shows every value whole and holds the stops still (${colorScheme})`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme });
    const worker = await connect(page);
    expect(await edges(page)).toEqual(EDGES);
    const states = new Map<string, Map<number, Look>>();
    states.set('off', await looks(page, `${colorScheme}-off`));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('[data-tab="spindle"]').click();
    await page.getByRole('button', { name: 'CW', exact: true }).click();
    await page.locator('[data-action="motion-confirm"]').click();
    await expect(page.locator(`${STRIP} [data-readout="Spindle"]`)).toContainText('rpm');
    states.set('on', await looks(page, `${colorScheme}-on`));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Off', exact: true }).click();
    // Coolant comes on after 30 moves, so the job is seen first without it, then with it.
    const more = Array.from({ length: 600 }, (_, i) => `G1 X${i % 2 === 0 ? 5 : 0} Y${(15 + i * 0.5).toFixed(1)} F800`);
    await open(page, zigzag(30, ['M8', ...more, 'M5', 'M9'], ['M3 S16000']));
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
    await expect(page.locator(`${STRIP} [data-readout="Spindle"]`)).toContainText('rpm', { timeout: 10_000 });
    await expect(page.locator(`${STRIP} [data-readout="Coolant"]`)).toBeHidden();
    states.set('job', await looks(page, `${colorScheme}-job`));
    await expect(page.locator(`${STRIP} [data-readout="Coolant"]`)).toBeVisible({ timeout: 30_000 });
    states.set('job with coolant', await looks(page, `${colorScheme}-coolant`));
    expect(await edges(page)).toEqual(EDGES);
    // Paused: the strip's own words take up to three lines.
    await page.locator(`${STRIP} [data-safety="W2"]`).click();
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
    states.set('paused', await looks(page, `${colorScheme}-paused`));
    // A limit switch trips: the strip shows the alarm and its words, up to three lines too.
    await worker.evaluate(() => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: { injectLimitSwitch(input: number): void }[] } };
      scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectLimitSwitch(2);
    });
    await expect(page.locator(STRIP)).toHaveAttribute('data-tone', 'alarm', { timeout: 10_000 });
    states.set('alarm', await looks(page, `${colorScheme}-alarm`));
    // The cable comes out: the strip says the board is lost and offers Reconnect, in the same height.
    await worker.evaluate(() => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(reason: string): void } }[] } };
      scope.__RUN_FAKE_SERIAL__.ports.at(-1)!.endpoint.disconnect('USB pulled');
    });
    await expect(page.locator(STRIP).getByRole('button', { name: 'Reconnect' })).toBeVisible({ timeout: 10_000 });
    states.set('lost', await looks(page, `${colorScheme}-lost`));
    expectSteady(states, 'off');
  });
}
