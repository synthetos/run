/**
 * No notice ever pushes Pause or Stop job out of a narrow window, or covers them (STRIP-1, 2026-12-31). At 480 px the
 * words of a Pause on an idle machine fitted beside Disconnect only because the machine's name shrank to nothing: it
 * stood in a column of single letters, the strip grew to 973 px, and both buttons left the window.
 */
import type { Page } from '@playwright/test';
import { STOP_TEXT, w10, w30, w48, w50 } from '../../../packages/safety/src/index.ts';
import { connect } from './boardSetup.ts';
import { expect, test } from './fixtures.ts';

const WIDTHS = [320, 390, 400, 480, 560, 650];
/** A short window: a strip that grows shows here first. */
const HEIGHT = 568;
const LOOK = 'Look at the machine: if it moves, use your E-stop.';
const RESET = 'Reset or power-cycle the controller, then reload this page and connect again.';
const ORPHAN = `${LOOK} The board reported being paused, moving or holding queued moves that this page didn't send. To clear them, reset or power-cycle the controller, then reload this page and connect again.`;
const LONG_MACHINE = 'NorthwesternWorkshop PrecisionFabricator';
const NAMES = ['TinyG v8', `${LONG_MACHINE} · TinyG v8`];

/** A piece of the page: tag, class, and its text or children. */
interface Piece { readonly tag: string; readonly cls: string; readonly data?: Readonly<Record<string, string>>; readonly inside: string | readonly Piece[] }

interface Notice {
  readonly name: string;
  readonly title: string;
  readonly tone: string;
  readonly meta: Piece;
  /** Under the strip: the result of a stop, and why Disconnect was refused. */
  readonly under?: readonly Piece[];
}

const piece = (tag: string, cls: string, inside: Piece['inside']): Piece => ({ tag, cls, inside });

/** The band of a Pause, as MachineStrip.ts builds it. */
function band(title: string, tone: string, state: string, words: readonly Piece[]): Notice {
  return { name: state, title, tone, meta: { ...piece('div', `state-meta state-band${state === 'pause-no-answer' ? ' warn' : ''}`, words), data: { state } } };
}

/** The pill and text of a connected board. A third word, `opens`: the pill opens the details. */
function told(title: string, tone: string, pill: readonly [string, string, 'opens'?] | null, text: string): Notice {
  const opens = pill?.[2] !== undefined;
  const pills = pill === null ? [] : [piece('span', `pill ${pill[1]}`, opens ? [piece('button', 'help-trigger', pill[0])] : pill[0])];
  return { name: title, title, tone, meta: { ...piece('div', 'state-meta', [...pills, piece('span', 'meta-text', text)]), data: { state: 'connected', ...(opens ? { fit: '' } : {}) } } };
}

const words = (text: string, note?: string) => piece('span', 'band-text', [piece('strong', '', text), ...(note === undefined ? [] : [piece('span', 'state-band-note', ` ${note}`)])]);
const resume = piece('button', 'small resume', 'Resume');
const idlePause = band('Machine idle', 'live', 'paused-idle', [words(STOP_TEXT.pausedIdle)]);

const NOTICES: readonly Notice[] = [
  told("Moves this page didn't send", 'alarm', ['Check the machine', 'danger'], ORPHAN),
  told('Job connection lost', 'alarm', ['Check the machine', 'danger'], `${LOOK} ${RESET}`),
  told('Connection lost', 'alarm', ['Lost', 'danger'], 'The machine may still be moving. Use your E-stop if anything is unsafe.'),
  told('Fault', 'alarm', ['Fault', 'danger'], 'The session stopped trusting the link.'),
  told('Alarm', 'alarm', ['Alarm', 'danger'], 'The controller reports an alarm. Check the machine.'),
  band(STOP_TEXT.pausedSpindleOn, 'hold', 'held', [words(w30(), w10()), resume]),
  band(STOP_TEXT.paused, 'hold', 'held', [words(STOP_TEXT.paused), resume]),
  band('Moving', 'run', 'pause-no-answer', [words(STOP_TEXT.pauseNoAnswer)]),
  idlePause,
  band('Moving', 'run', 'pausing', [words(STOP_TEXT.pausing)]),
  told('Firmware update needed', 'warn', ['Update required', 'warn', 'opens'], w50({ fb: '449.01', minimum: '450.07' })),
  told('Connected · settings to review', 'live', [w48(), 'warn'], 'The board’s settings differ from this computer’s reference.'),
  told('No reports from the board', 'warn', ['Stale', 'warn'], 'Nothing has arrived from the board for a while. Commands are blocked; what you see may be out of date.'),
  told('Machine idle', 'live', null, STOP_TEXT.stopped),
  {
    ...idlePause, name: 'paused-idle with both lines under the strip',
    under: [
      piece('p', 'strip-disconnect-refused', 'A job is running. Stop it first, then disconnect.'),
      piece('p', 'stop-outcome not-delivered', `${STOP_TEXT.notDelivered} (TinyG v8). Stop job went out as Pause (feedhold) to TinyG v8. Use your E-stop to remove power.`),
    ],
  },
];

const PHONE = piece('div', 'pendant', [piece('button', 'pendant-chip', [piece('span', 'pair-icon', '▯')])]);

/** Puts a copy of the real strip in its place, so that no report changes the words while they are measured. */
async function freeze(page: Page): Promise<void> {
  await page.evaluate(() => {
    const strip = document.querySelector('.statebar')!;
    strip.replaceWith(strip.cloneNode(true));
  });
}

/** Fills the copy with a notice. `phone`: with the phone's button beside Disconnect. */
async function show(page: Page, notice: Notice, name: string, phone: boolean): Promise<void> {
  const parts = name.split(' · ').map((part, i) => piece('span', 'name-part', i === 0 ? part : `· ${part}`));
  const beside = [...(phone ? [PHONE] : []), notice.meta];
  await page.evaluate(({ title, tone, parts, beside, under }) => {
    const build = (p: Piece): HTMLElement => {
      const el = document.createElement(p.tag);
      el.className = p.cls;
      Object.assign(el.dataset, p.data);
      el.append(...(typeof p.inside === 'string' ? [p.inside] : p.inside.map(build)));
      return el;
    };
    for (const old of document.querySelectorAll('.statebar > :is(.state-meta, .pendant), .stop-outcome, .strip-disconnect-refused')) old.remove();
    const strip = document.querySelector<HTMLElement>('.statebar')!;
    strip.dataset['tone'] = tone;
    strip.querySelector('[data-strip="state"]')!.textContent = title;
    strip.querySelector('.name-parts')!.replaceChildren(...parts.map(build));
    strip.querySelector('.strip-connection')!.after(...beside.map(build));
    strip.after(...under.map(build));
  }, { title: notice.title, tone: notice.tone, parts, beside, under: notice.under ?? [] });
}

/** What is wrong: a button outside the window, smaller than a finger or under something else, or a crushed name. */
function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const name = document.querySelector('.state-title')!.getBoundingClientRect().width;
    const crushed = name < 120 ? [`the name has ${String(Math.round(name))} px`] : [];
    return [...document.querySelectorAll('.stop-group button')].flatMap((button) => {
      const r = button.getBoundingClientRect();
      const where = `${button.textContent} ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(' ')}`;
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return [`outside: ${where}`];
      if (r.height < 44 || r.width < 120) return [`small: ${where}`];
      return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? [] : [`covered: ${where}`];
    }).concat(crushed);
  });
}

const CASES = NAMES.flatMap((name) => [false, true].flatMap((phone) => NOTICES.map((notice) => ({ name, phone, notice }))));

for (const width of WIDTHS) test(`no notice moves Pause or Stop job out of a window ${String(width)} px wide`, async ({ page }) => {
  await connect(page);
  await freeze(page);
  await page.setViewportSize({ width, height: HEIGHT });
  const wrong: string[] = [];
  for (const { name, phone, notice } of CASES) {
    await show(page, notice, name, phone);
    wrong.push(...(await faults(page)).map((f) => `${notice.name}, ${name}${phone ? ', phone button' : ''}: ${f}`));
  }
  expect(wrong).toEqual([]);
});

test('a real Pause on an idle machine with a long name leaves both buttons in the window', async ({ page }) => {
  const machine = { id: 'm-1', name: LONG_MACHINE, templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-11-18T00:00:00.000Z' };
  await page.addInitScript((value) => {
    localStorage.setItem('run.ws.machines', JSON.stringify({ v: 1, value: [value] }));
    localStorage.setItem('run.ws.machine-selected', JSON.stringify({ v: 1, value: value.id }));
  }, machine);
  await connect(page);
  await expect(page.locator('.statebar .name-parts')).toContainText(LONG_MACHINE);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.locator('.stop-button.pause').click();
    await expect(page.locator('.statebar [data-state="paused-idle"]')).toBeVisible();
    expect(await faults(page), `at ${String(width)} px`).toEqual([]);
  }
});
