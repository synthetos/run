/**
 * The machine strip never clips Pause or Stop job (SAFETY §4.1; first-time walk 2026-11-08, S1), in the built app
 * (fake-serial TEST build). While a job runs with the spindle on, the Spindle readout is at its longest
 * ("On · CW · 16 000 rpm commanded"); at every width from 1024 px up, and on a phone, both stop buttons are
 * wholly inside the window, at their full size, and nothing in the strip covers them. The readouts give way
 * instead (they shrink and end in an ellipsis, with the whole value as a title).
 */
import type { BrowserContext, Page } from '@playwright/test';
import { indicatorFit } from './phoneIndicator.ts';
import { expect, test } from './fixtures.ts';
import { connect as connectBoard } from './boardSetup.ts';
import { heldLocks, machineWorker, request } from './machineWorker.ts';
import { PORT, connect, open, phase, session, start, zigzag } from './jobFlow.ts';
import { fakeRecords, setupRecord } from './accountRecords.ts';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_SERIAL_SITE, REPO_ROOT } from '../src/served.ts';

async function localPairing(context: BrowserContext, baseURL: string | undefined) {
  const account = { subject: 'usr_alice', canConnect: true, display: '@alice' };
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/session') return route.fulfill({ json: { account, signIn: true, pendantV2: true } });
    if (url.pathname === '/api/identity') return route.fulfill({ json: { identity: { ...account, provider: 'run-session' } } });
    const file = join(REPO_ROOT, FAKE_SERIAL_SITE, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ status: 404, body: '' });
    if (url.pathname.includes('/pair.worker-')) {
      const body = "globalThis.WebSocket = class { protocol='run-pendant.v2'; " +
        "constructor(){setTimeout(()=>this.onopen(),5)} close(){} };\n" + readFileSync(file, 'utf8');
      return route.fulfill({ body, contentType: 'text/javascript' });
    }
    return route.fulfill({ path: file });
  });
}

function pairButton(page: Page) {
  return page.getByRole('button', { name: 'Pair a phone', exact: true });
}

async function expectNumbersWhole(page: Page) {
  for (const width of [1000, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expectStopsWhole(page, width);
    const numbers = page.locator('.statebar :is(.ro-feed, .ro-spindle) .whole-value');
    await expect(numbers).toHaveCount(2);
    expect(await numbers.evaluateAll(nodes => nodes.every(node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && [node.closest('strong'), node.closest('.readouts')].every(parent => {
        const frame = parent?.getBoundingClientRect();
        return frame && box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom;
      });
    }))).toBe(true);
  }
}

test.describe('Watch-only pairing', () => {
  // Simulate the eligible origin entirely from local fake-serial assets.
  test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
  test('an eligible account opens its pairing code before any board connects', async ({ page, context, baseURL }) => {
    await localPairing(context, baseURL);
    await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
    const other = await context.newPage();
    await fakeRecords(other, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
    await machineWorker(page);
    await machineWorker(other);
    await expect(pairButton(page)).toBeVisible();
    await expect(pairButton(other)).toBeVisible();
    await pairButton(page).click();
    await expect(page.locator('.pendant-panel svg[aria-label="Pairing code"]')).toBeVisible();
    await pairButton(other).click();
    await expect(other.getByText('Pairing is open in another Run window.')).toBeVisible();
    await other.locator('.pendant-panel').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => heldLocks(page, 'synthetos-pendant:')).toEqual([]);
    await pairButton(other).click();
    await expect(other.locator('.pendant-panel svg[aria-label="Pairing code"]')).toBeVisible();
    await other.close();
  });
});

test.describe('Pendant strip fit', () => {
  test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
  for (const colorScheme of ['light', 'dark'] as const) {
    test('pendant fit ' + colorScheme, async ({ page, context, baseURL }) => {
      await page.emulateMedia({ colorScheme });
      await localPairing(context, baseURL);
      await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
      const button = pairButton(page);
      const dialog = page.getByRole('dialog', { name: 'Pair a phone', exact: true });
      const code = dialog.getByRole('img', { name: 'Pairing code', exact: true });
      const worker = await connect(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.locator('[data-tab=spindle]').click();
      const off = '[data-output-off][data-machine-control=spindle]';
      await expect(page.locator(off)).toBeEnabled();
      const idle = await measure(page, off);
      await button.click();
      await expect(code).toBeVisible();
      expect(await measure(page, off)).toEqual({ ...idle, uncovered: true });
      await expect(page.locator(off)).toBeEnabled();
      await page.locator(off).click();
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(button).toBeFocused();
      await open(page, zigzag(100, [], ['M3 S16000', 'M8']).replace('M30', 'M5\nM9\nM30'));
      await start(page);
      await expect.poll(() => phase(worker)).toBe('running');
      await expect(page.locator('[data-region="machine-strip"] [data-readout="Spindle"]')).toContainText('rpm');
      await expectNumbersWhole(page);
      const controls = () => Promise.all([measure(page, PAUSE), measure(page, STOP), measure(page, off)]);
      const before = await controls();
      expect(before.every(control => control.uncovered)).toBe(true);
      await button.click();
      await expect(code).toBeVisible();
      await expectStopsWhole(page, 1280);
      expect(await controls()).toEqual(before);
      await expect(page.locator(off)).toBeEnabled();
      await page.locator(off).click({ trial: true });
      expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([1280, 800]);
      await page.locator(PAUSE).click();
      await expect.poll(() => phase(worker)).toBe('paused');
      await expect(code).toBeVisible();
      await expectStopsWhole(page, 1280);
      await page.locator(STOP).click();
      await expect.poll(() => phase(worker)).toBe('stopped');
    });
  }
});

const STOP = '[data-region="machine-strip"] [data-action="stop-job"]';
const PAUSE = '[data-region="machine-strip"] [data-safety="W2"]';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The button's box, and whether its centre and its four inner corners hit the button itself (nothing covers it). */
async function measure(page: Page, selector: string): Promise<{ box: Box; uncovered: boolean }> {
  return page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const points: [number, number][] = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + 2, r.top + 2],
      [r.right - 2, r.top + 2],
      [r.left + 2, r.bottom - 2],
      [r.right - 2, r.bottom - 2],
    ];
    const uncovered = points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === el || el.contains(hit));
    });
    return { box: { x: r.left, y: r.top, width: r.width, height: r.height }, uncovered };
  });
}

async function expectStopsWhole(page: Page, width: number): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  for (const selector of [PAUSE, STOP]) {
    const { box, uncovered } = await measure(page, selector);
    expect(box.x, `${selector} starts inside the window at ${width} px ${JSON.stringify({ box, viewport })}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${selector} ends inside the window at ${width} px ${JSON.stringify({ box, viewport })}`).toBeLessThanOrEqual((viewport?.width ?? 0) + 0.5);
    expect(box.height, `${selector} keeps its height at ${width} px ${JSON.stringify({ box, viewport })}`).toBeGreaterThanOrEqual(42);
    expect(uncovered, `nothing covers ${selector} at ${width} px`).toBe(true);
    if (width > 650) expect(box.width, `${selector} keeps its width at ${width} px ${JSON.stringify({ box, viewport })}`).toBeGreaterThanOrEqual(118);
  }
}

test('while a job runs with the spindle on, Pause and Stop job are whole and uncovered at 1024, 1280, 1440 and 390 px', async ({ page }) => {
  test.setTimeout(420_000); // eight widths, each measured while the software-drawn 3D view holds the page about half a second a frame
  const worker = await connect(page);
  // Long enough (about 6 minutes of moves) that the job, and so the flood coolant, is still on at the last width: with
  // 120 moves the job reached M9 before the phone width on a slow CI runner, and Coolant rightly read Off and hid (CI
  // run 42706629535).
  await open(page, zigzag(900, [], ['M3 S16000', 'M8']).replace('M30', 'M5\nM9\nM30'));
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  // The board reports the spindle on: the Spindle readout is at its longest.
  await expect(page.locator('[data-region="machine-strip"] [data-readout="Spindle"]')).toContainText('rpm', { timeout: 10_000 });
  for (const level of ['advanced', 'simple'] as const) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    for (const [width, height] of [[1024, 720], [1280, 720], [1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      await expectStopsWhole(page, width);
      expect((await session(worker)).job?.phase, `the job still runs at ${String(width)} px`).toBe('running');
      // Coolant is on: its readout shows at every width (owner, 2026-11-08), and still never pushes the stops out.
      await expect(page.locator('[data-region="machine-strip"] [data-readout="Coolant"]'), `Coolant at ${String(width)} px`).toBeVisible();
    }
  }
  // A shortened readout still says all of it, as its title.
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect(page.locator('[data-region="machine-strip"] [data-readout="Spindle"]')).toHaveAttribute('title', /rpm/);
  expect((await session(worker)).job?.phase).toBe('running');
});

const readOnly = { build: { fb: 450.9, fv: 0.97, hv: 8, layout: 10002 } };

async function orphaned(page: Page, locked: boolean): Promise<void> {
  const worker = await machineWorker(page);
  await worker.evaluate(next => {
    type Feed = (bytes: Uint8Array) => void;
    type Port = { endpoint: { onHostData(listener: Feed): () => void; hostWrite: Feed } };
    const ports: Port[] = [];
    ports.push = port => {
      const endpoint = port.endpoint;
      const subscribe = endpoint.onHostData.bind(endpoint);
      endpoint.onHostData = receive => {
        const send = endpoint.hostWrite.bind(endpoint);
        endpoint.hostWrite = bytes => {
          // The simulated board reports motion just before the last probe answer.
          if (new TextDecoder().decode(bytes).includes('spph')) receive(new TextEncoder().encode('{"sr":{"vel":12}}\n'));
          send(bytes);
        };
        return subscribe(receive);
      };
      ports[ports.length] = port;
      return ports.length;
    };
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[]; next: unknown } }).__RUN_FAKE_SERIAL__ = { ports, next };
  }, locked ? readOnly : null);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect(page.locator('[data-strip="state"]')).toHaveText("Moves this page didn't send");
  if (locked) await expect.poll(async () => (await session(worker)).overlays).toContain('READ_ONLY');
}

const longName = 'NorthwesternWorkshop PrecisionFabricator';
async function prepare(page: Page, scenario: string): Promise<void> {
  const locked = scenario.startsWith('locked');
  const state = scenario.replace(/^locked-/, '');
  if (state === 'orphan') return orphaned(page, locked);
  if (state === 'long') {
    const content = { id: 'm-1', name: longName, templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-11-18T00:00:00.000Z' };
    await page.addInitScript(machine => {
      localStorage.setItem('run.ws.machines', JSON.stringify({ v: 1, value: [machine] }));
      localStorage.setItem('run.ws.machine-selected', JSON.stringify({ v: 1, value: machine.id }));
    }, content);
  }
  const worker = state === 'running' ? await connect(page) : await connectBoard(page, locked
    ? readOnly
    : { eeprom: { __layout: 10002, xjm: 0, xsx: 2 } });
  if (state === 'running') {
    await open(page, zigzag(300, [], ['M3 S16000', 'M8']));
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
    await expect(page.locator('[data-strip="state"]')).toHaveText('Moving');
    await page.locator('[data-region="rail"] [data-view="board"]').click();
  }
  if (locked) await expect(page.locator('.statebar .meta-text')).toHaveText('450.90 is newer than Run supports');
  if (state === 'long') await expect(page.locator('.statebar .name-parts')).toContainText(longName);
  if (state === 'lost' || state === 'fault') {
    await worker.evaluate(mode => {
      const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: {
        ports: { endpoint: { device: { resetBoard(): void }; disconnect(reason: string): void } }[];
      } }).__RUN_FAKE_SERIAL__;
      const endpoint = registry.ports.at(-1)?.endpoint;
      if (mode === 'lost') endpoint?.disconnect('USB pulled');
      if (mode === 'fault') endpoint?.device.resetBoard();
    }, state);
    const title = state === 'lost' ? 'Connection lost' : 'Fault';
    await expect(page.locator('[data-strip="state"]')).toHaveText(title);
  }
  await page.evaluate(() => document.fonts.ready);
}

const phones = [[320, 568], [320, 640], [340, 640], [360, 640], [375, 667], [390, 844]] as const;

for (const state of ['idle', 'locked', 'long', 'lost', 'fault', 'orphan', 'running', 'locked-long', 'locked-orphan', 'locked-lost', 'locked-fault']) {
  test(`Pause and Stop job fit on short phones with the machine state ${state}`, async ({ page }) => {
    await prepare(page, state);
    for (const [width, height] of phones) {
      const viewport = { width, height };
      await page.setViewportSize(viewport);
      await page.evaluate(() => document.fonts.ready);
      // setViewportSize can return before the resize event updates belowStrip.
      // Check the first frame after resize, without retrying a covered button.
      if (state.endsWith('orphan') || state.endsWith('fault')) {
        const edges = await page.evaluate(async () => {
          await new Promise<number>(resolve => requestAnimationFrame(resolve));
          return {
            top: document.querySelector('.banner-modal')!.getBoundingClientRect().top,
            bottom: document.querySelector('.statebar')!.getBoundingClientRect().bottom,
          };
        });
        expect(edges.top).toBeGreaterThanOrEqual(Math.round(edges.bottom));
      }
      const strip = await page.locator('.statebar').boundingBox();
      const title = await page.locator('.statebar .state-title').boundingBox();
      expect(title?.width, JSON.stringify({ title, strip, viewport })).toBeGreaterThanOrEqual(150);
      for (const selector of [PAUSE, STOP]) {
        const { box, uncovered } = await measure(page, selector);
        const spare = height - box.y - box.height;
        const detail = `${selector} ${JSON.stringify({ box, strip, viewport, spare })}`;
        if (selector === STOP) expect(spare, detail).toBeGreaterThanOrEqual(16);
        expect(box.y, detail).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, detail).toBeLessThanOrEqual(height);
        expect(box.height, detail).toBe(44);
        expect(box.x, detail).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, detail).toBeLessThanOrEqual(width);
        expect(uncovered, detail).toBe(true);
      }
    }
  });
}

async function checkButtons(page: Page, required: string[], width: number): Promise<void> {
  const misses = await page.evaluate(selectors => {
    const errors: string[] = [];
    for (const selector of selectors) {
      const targets = document.querySelectorAll<HTMLButtonElement>(selector + ':enabled');
      if (targets.length === 0) errors.push('missing ' + selector);
      for (const button of targets) {
        const r = button.getBoundingClientRect();
        if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.bottom > innerHeight || r.right > innerWidth ||
          !button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) {
          errors.push(selector + ' ' + JSON.stringify(r));
        }
      }
    }
    return errors;
  }, required);
  expect(misses, 'at ' + width).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test('observer receipts and account notices leave stop controls reachable in ' + theme, async ({ page }) => {
    await connect(page);
    const tab = await page.context().newPage();
    await tab.emulateMedia({ colorScheme: theme });
    await machineWorker(tab);
    await expect(tab.locator('[data-observer=controlled]')).toBeVisible();
    await tab.locator('[data-action="pause-request"]').click();
    await expect(tab.locator('[data-stop-outcome]')).toBeVisible();
    await tab.evaluate(() => {
      const refusal = document.createElement('p');
      refusal.className = 'strip-disconnect-refused';
      refusal.textContent = 'Disconnect';
      document.querySelector('.statebar')!.after(refusal);
      const toast = document.createElement('aside');
      toast.className = 'toast library-sync-notice';
      toast.textContent = 'Saved to your account';
      document.querySelector('[data-library-sync]')!.append(toast);
    });
    for (const width of [1280, 820, 390]) {
      await tab.setViewportSize({ width, height: 800 });
      for (const kind of ['delivered', 'not-delivered']) {
        await tab.evaluate(state => {
          const receipt = document.querySelector('[data-stop-outcome]')!;
          receipt.textContent = state.repeat(16);
          receipt.className = 'stop-outcome ' + state;
        }, kind);
        await checkButtons(tab, [PAUSE, STOP, '[data-action=pause-request]', '[data-action=stop-job-request]'], width);
      }
    }
  });

  test('an owner can reach Off and Cancel with failure receipts and a sync notice in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await connect(page);

    await page.evaluate(() => {
      const strip = document.querySelector('.statebar')!;
      for (const style of ['stop-outcome not-delivered', 'strip-disconnect-refused', 'toast library-sync-notice']) {
        const message = document.createElement('p');
        message.className = style;
        message.textContent = 'The connection changed. '.repeat(6);
        if (style.startsWith('toast')) document.querySelector('[data-library-sync]')!.append(message);
        else strip.after(message);
      }
    });
    for (const width of [1280, 820, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('[data-tab=spindle]').click();
      await checkButtons(page, [PAUSE, STOP, '[data-output-off]'], width);
      await page.getByRole('button', { name: 'CW', exact: true }).click();
      await checkButtons(page, [PAUSE, STOP, '[data-action=motion-cancel]'], width);
      await page.locator('[data-action=motion-cancel]').click();
    }
  });
}

test.describe('Control indicator', () => {
  test.use({ baseURL: 'https://staging.run.synthetos.com', serviceWorkers: 'block' });
  for (const colorScheme of ['light', 'dark'] as const) {
    test('keeps the strip still in ' + colorScheme, async ({ page, context, baseURL }) => {
      await page.emulateMedia({ colorScheme });
      await localPairing(context, baseURL);
      await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
      await connect(page);
      for (const width of [1280, 1000, 390]) await indicatorFit(page, width, expectStopsWhole);
    });
  }
});
