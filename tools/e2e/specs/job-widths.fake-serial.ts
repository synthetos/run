/**
 * The running Job page at every laptop width (owner 2026-12-31): no page scroll, Pause and Stop job whole in the strip
 * and in the card, both override rows whole, and the colour key not cut, running and paused. Each fit is measured in
 * spare pixels. A phone taking control moves nothing and leaves the rows' buttons on.
 */
import type { Page } from '@playwright/test';
import { fakeRecords, setupRecord } from './accountRecords.ts';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';
import { localPairing } from './pairingRoute.ts';

const BOARD = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } };
const WIDTHS = [1100, 1180, 1240, 1280, 1366, 1440] as const;

interface Fit { readonly scroll: readonly number[]; readonly cut: readonly string[]; readonly spare: Readonly<Record<string, number>> }

/** What is cut or covered, and the pixels to spare at the right of each part's own box. */
function measure(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const cut: string[] = [];
    const spare: Record<string, number> = {};
    const whole = (name: string, selector: string, frame: DOMRect): void => {
      const found = [...document.querySelectorAll<HTMLElement>(selector)].filter((e) => e.getClientRects().length > 0);
      if (found.length === 0) cut.push(`${name}: not shown`);
      for (const el of found) {
        const r = el.getBoundingClientRect();
        spare[name] = Math.min(spare[name] ?? Infinity, Math.round(frame.right - r.right));
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (r.left < frame.left - 0.5 || r.right > frame.right + 0.5 || r.top < frame.top - 0.5 || r.bottom > frame.bottom + 0.5) cut.push(`${name}: outside its box`);
        if (el.scrollWidth > el.clientWidth + 1) cut.push(`${name}: cut inside`);
        if (hit === null || !(el.contains(hit) || hit.contains(el))) cut.push(`${name}: covered`);
      }
    };
    const page = new DOMRect(0, 0, innerWidth, innerHeight);
    const card = document.querySelector('.job-work-panel')!.getBoundingClientRect();
    const row = document.querySelector('.job-view .timeline')!.getBoundingClientRect();
    whole('strip stop buttons', '[data-region="machine-strip"] .stop-group button', page);
    whole('card stop buttons', '.job-work-panel :is([data-machine-control="job-pause"], [data-machine-control="job-stop"])', card);
    whole('override rows', '.job-work-panel .ov-row', card);
    whole('override buttons', '.job-work-panel .override-buttons button', card);
    whole('key', '.job-view .timeline [data-planner-legend]', row);
    return { scroll: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight], cut, spare };
  });
}

async function expectFits(page: Page, state: string): Promise<void> {
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    for (const width of WIDTHS) for (const height of [700, 800]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      const at = `${state}, ${level}, ${String(width)} × ${String(height)}`;
      const fit = await measure(page);
      expect.soft(fit.scroll, `page scroll: ${at}`).toEqual([0, 0]);
      expect.soft(fit.cut, at).toEqual([]);
      expect.soft(await runStepFaults(page, RUN_STEP), `the Run step's words: ${at}`).toEqual([]);
      expect.soft(fit.spare['key'], `spare right of the key: ${at}`).toBeGreaterThanOrEqual(8);
      expect.soft(fit.spare['override buttons'], `spare right of the rows' buttons: ${at}`).toBeGreaterThanOrEqual(8);
      if (process.env['RUN_SHOW_SPARE'] !== undefined) console.log(`SPARE ${at} ${JSON.stringify(fit.spare)}`);
    }
  }
}

/** The longest words the Run step can say (stepValues.ts; jobPageText.test.ts pins the list). */
const RUN_STEP = ['Turning the spindle and coolant off', 'Stopping at the next stop point', 'Checking again with this board', 'Stopped at a breakpoint'];

/** Each text put in the Run step: what is cut, or changes a box of the step bar or of the picture under it. */
function runStepFaults(page: Page, texts: readonly string[]): Promise<string[]> {
  return page.evaluate((list) => {
    const step = document.querySelector<HTMLElement>('[data-job-step="run"]')!;
    const small = step.querySelector('small')!;
    const frame = (): string => JSON.stringify([...document.querySelectorAll('.job-step-bar, .job-step-bar button, .job-view .viewer')].map((e) => e.getBoundingClientRect()));
    const was = small.textContent;
    const before = frame();
    const bad = list.filter((text) => {
      small.textContent = text;
      const box = step.getBoundingClientRect();
      const copy = step.querySelector('.step-copy')!.getBoundingClientRect();
      // The bar's progress line is its lowest 3 px.
      return small.scrollWidth > small.clientWidth || small.scrollHeight > small.clientHeight + 1 || copy.top < box.top || copy.bottom > box.bottom - 3 || frame() !== before;
    });
    small.textContent = was;
    return bad;
  }, texts);
}

/** The box of every part of the strip and of the Job page. */
function boxes(page: Page): Promise<string[]> {
  return page.locator('.statebar > *, .stop-group button, .job-step-bar, .job-view .viewer, .job-view .timeline, .job-view .dock, .ov-row, .ready-buttons button')
    .evaluateAll((nodes) => nodes.map((n) => JSON.stringify(n.getBoundingClientRect())));
}

test('running and paused, the page fits at every laptop width', async ({ page }) => {
  test.setTimeout(180_000);
  const worker = await connect(page, BOARD);
  await open(page, zigzag(250, [], ['M3 S11000']));
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('running');
  await expectFits(page, 'running');
  await page.locator('[data-region="machine-strip"] [data-safety="W2"]').click();
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
  await expectFits(page, 'paused');
});

test.describe('A phone in control', () => {
  test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
  test('nothing on the Job page moves, and the rows\' buttons stay on', async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    await localPairing(context, baseURL);
    await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
    const worker = await connect(page, BOARD);
    await open(page, zigzag(120));
    await page.setViewportSize({ width: 1280, height: 800 });
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('running');
    await expect(page.getByRole('button', { name: 'Feed plus 10%' })).toBeEnabled();
    // A connected phone first watches, then takes control: PairChipV2.tsx's two states and pairWords.ts's words, set by hand.
    const phone = (control: string, words: string): Promise<void> => page.locator('.pendant-chip').evaluate((el, [state, text]) => {
      el.setAttribute('data-control', state);
      el.querySelector('span')!.textContent = text;
    }, [control, words] as const);
    await phone('watch', 'Phones');
    const watching = await boxes(page);
    await phone('held', 'A phone has control.');
    expect(await boxes(page)).toEqual(watching);
    for (const name of ['Feed plus 10%', 'Feed minus 10%', 'Spindle plus 10%', 'Spindle minus 10%']) await expect(page.getByRole('button', { name })).toBeEnabled();
  });
});
