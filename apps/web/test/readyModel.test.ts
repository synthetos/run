/**
 * T-S117 (as redesigned, owner 2026-11-09): the Run step's "Ready to start?" list. Start is enabled only when no item
 * is blocked or still checking and the one tick is given; the tick lists exactly the confirmations that apply (C31,
 * C36 and C32); the travel question (C40, or C41 which also answers C36) is asked at Start; every
 * blocker says its real reason and the action that clears it.
 */
import { describe, expect, it } from 'vitest';
import { readyModel, type ReadyInput } from '../src/workspace/run/readyModel.ts';
import { tickText,travelPastText, travelUncheckedText } from '../src/workspace/run/runCopy.ts';

const READY: ReadyInput = {
  connected: true,
  jobsOn: true,
  block: null,
  wait: null,
  fileName: 'part.nc',
  check: { state: 'done', lines: 29710, toolChanges: 5, seconds: 21600 },
  zero: { state: 'match', comparable: true },
  homed: true,
  homedBy: 'homing',
  canHome: true,
  travel: { kind: 'fits' },
  modes: 'Absolute, mm',
  feeds: 'Feeds: within range',
  spindle: { starts: false, speeds: '' },
};

const PAST = { kind: 'past', axis: 'Y', line: 34, reach: -1.6, limit: 0, unit: 'mm', more: 0, text: 'line 34: Y would reach machine -1.6 mm', homeable: true } as const;

const marks = (input: ReadyInput): Record<string, string> => Object.fromEntries(readyModel(input).items.map((i) => [i.id, i.mark]));

describe('readyModel', () => {
  it('a healthy, homed board with the file checked: nothing blocks, no tick, Start asks nothing first', () => {
    const m = readyModel(READY);
    expect(m.blocked).toBe(false);
    expect(m.tick).toEqual([]);
    expect(m.travelAsk).toBeNull();
    expect(marks(READY)).toEqual({ file: 'done', zero: 'done', position: 'done', travel: 'done', modes: 'done', feeds: 'info', tool: 'info' });
    expect(m.items.find((i) => i.id === 'file')?.summary).toBe('Checked. 29,710 lines, about 6 h 00 min.');
  });

  it('not homed: Position needs you with Home, and the one tick adds C36', () => {
    const m = readyModel({ ...READY, homed: false });
    expect(m.items.find((i) => i.id === 'position')).toMatchObject({ mark: 'needs', summary: 'Not homed.', actions: [{ id: 'home', label: 'Home' }] });
    expect(m.tick).toEqual(['unhomed']);
    expect(readyModel({ ...READY, homed: false, canHome: false }).items.find((i) => i.id === 'position')?.actions).toEqual([]);
  });

  it('a move past the travel of an axis that is not homed: asked at Start (C41), which also answers C36, so the tick leaves it out', () => {
    const m = readyModel({ ...READY, homed: false, travel: PAST });
    expect(m.travelAsk).toEqual(PAST);
    expect(m.tick).toEqual([]);
    expect(m.items.find((i) => i.id === 'travel')).toMatchObject({ mark: 'needs', summary: 'Line 34 goes past Y.', actions: [{ id: 'home', label: 'Home Y' }] });
    expect(travelPastText(PAST)).toEqual({ title: 'This job goes past the Y limit.', body: "Line 34 moves Y to -1.6 mm. Y stops at 0 mm. Y isn't homed, so its position may be off." });
    // `more` counts moves (split long ones), not lines: no number, only that others go past too.
    expect(travelPastText({ ...PAST, more: 59119 }).body).toMatch(/ Other lines go past too\.$/);
  });

  it('a travel that could not be checked: asked at Start (C40); not homed keeps C36 in the tick', () => {
    const unchecked = { kind: 'unchecked', why: 'the travel limits of X were not read', text: 'the travel limits of X were not read' } as const;
    const m = readyModel({ ...READY, homed: false, travel: unchecked });
    expect(m.travelAsk).toEqual(unchecked);
    expect(m.tick).toEqual(['unhomed']);
    expect(travelUncheckedText(unchecked.why)).toEqual({ title: "Run can't check this job against the travel.", body: 'The travel limits of X were not read. Start only if every move fits.' });
  });

  it('never offers to save over an existing plan on a mismatch', () => {
    const actions = (hasPlan: boolean) => readyModel({ ...READY, zero: { state: 'differs', comparable: true, hasPlan } }).items.find(i => i.id === 'zero')?.actions;
    expect(actions(true)).toEqual([{ id: 'place', label: 'Go to Zero' }]);
    expect(actions(false)).toEqual([{ id: 'save-zero', label: "Use the board's zero" }]);
  });

  it('work zero not the plan’s adds C31; not read yet blocks; the spindle adds C32', () => {
    expect(readyModel({ ...READY, zero: { state: 'differs', comparable: true } }).tick).toEqual(['workZero']);
    const hidden = readyModel({ ...READY, zero: { state: 'differs', comparable: false, comparison:['Board X 0'] } });
    expect(hidden.items.find(i => i.id === 'zero')?.comparison).toEqual([]);
    expect(readyModel({ ...READY, zero: { state: 'differs', comparable: false } }).items.find((i) => i.id === 'zero')?.summary).toBe('Can’t compare.');
    const measured = readyModel({ ...READY, zero: { state: 'differs', comparable: true, distance: '10 mm from your plan (Z 9.9 mm lower).', comparison: ['Board Z 8.50'] } });
    expect(measured.items.find(i => i.id === 'zero')).toMatchObject({ summary: '10 mm from your plan (Z 9.9 mm lower).', comparison: ['Board Z 8.50'] });
    expect(readyModel({ ...READY, zero: { state: 'unknown', comparable: false } }).blocked).toBe(true);
    const spindle = readyModel({ ...READY, spindle: { starts: true, speeds: '12,000 rpm' } });
    expect(spindle.tick).toEqual(['spindle']);
    expect(spindle.items.find((i) => i.id === 'spindle')?.summary).toBe('Run turns it on. 12,000 rpm.');
    expect(tickText(['workZero', 'unhomed', 'spindle'])).toBe("I confirm: the board's work zero · axes checked · hands clear.");
  });

  it('blockers: each is ✕ with its real reason and the action that clears it; nothing to tick until it is gone', () => {
    const notConnected = readyModel({ ...READY, connected: false, zero: null, homed: null, travel: null, spindle: null, check: { state: 'none' } });
    expect(notConnected.items[0]).toMatchObject({ id: 'machine', mark: 'blocked', summary: 'Not connected.', actions: [{ id: 'connect', label: 'Connect' }] });
    expect(notConnected.tick).toEqual([]);
    expect(readyModel({ ...READY, jobsOn: false }).items[0]).toMatchObject({ mark: 'blocked', summary: 'Running jobs isn’t on in this build.' });
    const flow = readyModel({ ...READY, block: { kind: 'not-approved', reason: 'flowControl', title: 'Run can’t control this board yet.', lines: ['Its flow control setting is ex = 3, which Run doesn’t know.'], actions: [{ id: 'disconnect', label: 'Disconnect' }] } });
    // The title in the list; the full, real reason is the Position panel's card beside it.
    expect(flow.items[0]?.summary).toBe('Run can’t control this board yet.');
    expect(flow.items[0]?.actions).toEqual([{ id: 'disconnect', label: 'Disconnect' }]);
    expect(flow.blocked).toBe(true);
    expect(flow.tick).toEqual([]);
    // Behind the block the file is not checked yet: it says when it will be, never "checking" forever.
    const behind = readyModel({ ...READY, block: flow.items[0] === undefined ? null : { kind: 'not-approved', title: 'x', lines: [], actions: [] }, check: { state: 'checking' }, travel: null });
    expect(behind.items.find((i) => i.id === 'file')).toMatchObject({ mark: 'needs', summary: 'Checked once the board can run jobs.' });
    expect(behind.items.find((i) => i.id === 'travel')?.mark).toBe('needs');
    const unknown = readyModel({ ...READY, block: { kind: 'unknown', title: 'Position not verified.', lines: [], actions: [] } });
    expect(unknown.items[0]).toMatchObject({ summary: 'Position not verified.', actions: [{ id: 'verify', label: 'Check…' }] });
    const alarm = readyModel({ ...READY, block: { kind: 'alarm', title: 'The controller is in alarm, so it stopped.', lines: ['Clear the alarm before moving.'], actions: [{ id: 'clear-alarm', label: 'Clear alarm' }] } });
    expect(alarm.items[0]?.actions).toEqual([{ id: 'clear-alarm', label: 'Clear alarm' }]);
  });

  it('still checking is … and holds Start; a blocked file names its first finding', () => {
    expect(readyModel({ ...READY, check: { state: 'checking' } }).items.find((i) => i.id === 'file')).toMatchObject({ mark: 'waiting', summary: 'Checking with this board…' });
    expect(readyModel({ ...READY, wait: 'Setting up the connection…' }).items[0]).toMatchObject({ mark: 'waiting', summary: 'Setting up the connection…' });
    const blocked = readyModel({ ...READY, check: { state: 'blocked', line: 120, message: 'the arc radius does not match', more: 2 } });
    expect(blocked.items.find((i) => i.id === 'file')).toMatchObject({ mark: 'blocked', summary: 'Line 120: the arc radius does not match (+2 more)' });
    expect(blocked.blocked).toBe(true);
  });

  it('feeds is advisory: needs review offers Analyze but never blocks Start', () => {
    const m = readyModel({ ...READY, feeds: 'Feeds: needs review in Analyze' });
    expect(m.items.find((i) => i.id === 'feeds')).toMatchObject({ mark: 'info', summary: 'Not checked. Optional.', actions: [{ id: 'analyze', label: 'Check feeds' }] });
    expect(m.blocked).toBe(false);
  });
});

describe('the travel question when the work zero is not the plan\'s', () => {
  it('leads with Set work zero first; Start anyway is no longer the main button', async () => {
    const { renderToString } = await import('preact-render-to-string');
    const { h } = await import('preact');
    const { TravelModal } = await import('../src/workspace/run/TravelModal.tsx');
    const ask = { ...PAST, zeroFirst: true };
    const html = renderToString(h(TravelModal, { ask, onZero: () => undefined, onStart: () => undefined, onCancel: () => undefined }));
    expect(html).toMatch(/class="small primary" data-action="travel-zero"[^>]*>Set work zero first</);
    expect(html).toMatch(/class="small" data-action="travel-start"[^>]*>Start anyway</);
    expect(html).toContain("Your work zero isn't where you planned it.");
    const plain = renderToString(h(TravelModal, { ask: PAST, onStart: () => undefined, onCancel: () => undefined }));
    expect(plain).not.toContain('travel-zero');
    expect(plain).toMatch(/class="small primary" data-action="travel-start"/);
    // Cancel stands on the left and the main button on the right, as in C30.
    const order = (s: string) => [...s.matchAll(/<button[^>]*data-action="([^"]+)"/g)].map(m => m[1]);
    expect(order(html)).toEqual(['travel-cancel', 'travel-start', 'travel-zero']);
    expect(order(plain)).toEqual(['travel-cancel', 'travel-start']);
  });

  it('leads with the file\'s system while the board is in another one: a zero set there would not count (SY-4)', async () => {
    const { renderToString } = await import('preact-render-to-string');
    const { h } = await import('preact');
    const { TravelModal } = await import('../src/workspace/run/TravelModal.tsx');
    const html = renderToString(h(TravelModal, { ask: { ...PAST, zeroFirst: true, select: 'G54' }, onZero: () => undefined, onStart: () => undefined, onCancel: () => undefined }));
    expect(html).toMatch(/class="small primary" data-action="travel-select"[^>]*>Select G54 first</);
    expect(html).not.toContain('Set work zero first');
    expect(html).toMatch(/class="small" data-action="travel-start"[^>]*>Start anyway</);
  });
});

it('embedded blocked-file reason has no list repair or capitalized continuation', () => {
  const model = readyModel({ ...READY, check: { state: 'blocked', line: 2, message: 'The axis mode is unknown. Fix: Read settings.', more: 0 } });
  const summary = model.items.find(i => i.id === 'file')?.summary;
  expect(summary).toBe('Line 2: the axis mode is unknown');
  expect(summary).not.toMatch(/\.\.|: [A-Z]|Fix:/);
});

describe('competing Start checks', () => {
  const blocks = [
    { kind: 'observer', title: 'Another tab.', lines: ['Use it.'], actions: [] },
    { kind: 'unknown', title: 'Unknown', lines: [], actions: [] },
    { kind: 'alarm', title: 'Alarm.', lines: [], actions: [] },
  ] as const;
  const off = 'Running jobs isn’t on in this build.';
  const check = { state: 'checking' } as const;
  const cases: [Partial<ReadyInput>, string][] = [
    [{ connected: false, jobsOn: false }, 'Not connected.'],
    [{ connected: false, wait: 'Busy' }, 'Not connected.'],
    [{ jobsOn: false, wait: 'Busy' }, off],
  ];
  for (const block of blocks) {
    cases.push([{ connected: false, block }, block.kind === 'observer' ? 'Another tab. Use it.' : 'Not connected.']);
    cases.push([{ jobsOn: false, block }, off]);
    cases.push([{ block, wait: 'Busy' }, block.kind === 'unknown' ? 'Position not verified.' : block.title]);
  }
  it.each(cases)('shows the leading machine reason for %j before the file', (over, summary) => {
    for (const file of [READY, { ...READY, check }, { ...READY, fileName: null }, { ...READY, zero: null, travel: null }]) {
      const model = readyModel({ ...file, ...over });
      expect(model.items[0]).toMatchObject({ id: 'machine', summary });
      expect(model.items[1]?.id).toBe('file');
      expect(model.blocked).toBe(true);
      expect(model.tick).toEqual([]);
    }
  });

  it.each(['none', 'checking'] as const)('a missing file leads a %s check, then connection precedes jobs and approval', state => {
    const blocked = { ...READY, jobsOn: false, block: blocks[2], check: { state } };
    const file = (input: ReadyInput) => readyModel(input).items.find(i => i.id === 'file')?.summary;
    expect(file({ ...blocked, fileName: null, connected: false })).toBe('Open a G-code file.');
    expect(file({ ...blocked, connected: false })).toBe('Checked when you connect.');
    expect(file(blocked)).toBe('Checked once the board can run jobs.');
  });

  it('keeps confirmations in order and shows a mismatch ahead of the change count', () => {
    const model = readyModel({ ...READY, homed: false, zero: { state: 'differs', comparable: true },
      toolMismatch: { number: 4, summary: 'Different tool.' }, spindle: { starts: true, speeds: '5000 rpm' } });
    expect(model.items.filter(i => i.id === 'tool').map(i => i.summary)).toEqual(['Different tool.']);
    expect(model.tick).toEqual(['workZero', 'unhomed', 'spindle']);
  });

  it.each([[0, undefined], [1, '1 tool change. Run stops for it.'], [2, '2 tool changes. Run stops for each.']] as const)(
    'names %i changes with no mismatch', (toolChanges, summary) => {
      const model = readyModel({ ...READY, check: { state: 'done', toolChanges, lines: 5, seconds: null } });
      expect(model.items.find(i => i.id === 'tool')?.summary).toBe(summary);
    });
});

it('lists the tools and optional feed check before the tick items, without changing confirmation order', () => {
  const model = readyModel({ ...READY, homed: false, zero: { state: 'differs', comparable: true, hasPlan: true },
    spindle: { starts: true, speeds: '8000 rpm' }, feeds: 'Feeds: needs review in Analyze' });
  expect(model.items.filter(i => i.mark !== 'done').map(i => i.id)).toEqual(['tool','feeds','position','zero']);
  expect(model.items.find(i => i.id === 'zero')?.actions).toEqual([{ id:'place', label:'Go to Zero' }]);
  expect(model.tick).toEqual(['workZero','unhomed','spindle']);
});

it('says an override the board still holds in its own row, never at 100 % or when it was not read', () => {
  const rows = (overrides?: ReadyInput['overrides']) => {
    const { items, blocked, tick } = readyModel({ ...READY, spindle: { starts: true, speeds: '12 000 rpm' }, overrides });
    return { spindle: items.find(i => i.id === 'spindle')?.summary, feeds: items.find(i => i.id === 'feeds')?.summary, blocked, tick };
  };
  const plain = { spindle: 'Run turns it on. 12 000 rpm.', feeds: 'Within range', blocked: false, tick: ['spindle'] };
  expect(rows({ feed: 100, spindle: 110 })).toEqual({ ...plain, spindle: 'Run turns it on. 12 000 rpm. 110 % override still set.' });
  expect(rows({ feed: 90, spindle: 100 })).toEqual({ ...plain, feeds: 'Within range. 90 % override still set.' });
  for (const none of [undefined, { feed: null, spindle: null }, { feed: 100, spindle: 100 }]) expect(rows(none)).toEqual(plain);
  const unchecked = readyModel({ ...READY, feeds: 'Feeds: needs review in Analyze', overrides: { feed: 120, spindle: 100 } });
  expect(unchecked.items.find(i => i.id === 'feeds')?.summary).toBe('Not checked. Optional. 120 % override still set.');
});

import { zeroComparison, spindleSpeeds } from '../src/workspace/run/readyFacts.ts';
it('shows only differing axes in Simple, and both triples in Advanced', () => {
  const check = { state: 'differs' as const, board:{x:52,y:47,z:-58.65}, plan:{x:57,y:47,z:-58.65}, text:'' };
  expect(zeroComparison(check,false)).toEqual(['Board X 52.00 · plan X 57.00']);
  expect(zeroComparison(check,true)).toEqual(['Board X 52.00 · Y 47.00 · Z −58.65','Plan X 57.00 · Y 47.00 · Z −58.65']);
});
it('never guesses a dial position for a programmed speed', () => {
  const runs = [{tool:5,speeds:[10000]},{tool:1,speeds:[18000]}];
  const dial = [{setting:'1',rpm:10000},{setting:'3',rpm:18000}];
  expect(spindleSpeeds([10000,18000], runs, dial)).toBe('Dial 1 for T5, 3 for T1');
  expect(spindleSpeeds([10000,18000], runs, dial.slice(1))).toBe('10 000, then 18 000 rpm');
});
it('names the board speed beside the one the file asks for, only where the board changes it (bench 201, P1-6)', () => {
  const range = (low: number, high: number) => ({ low, high });
  const both = { cw: range(1000, 2000), ccw: range(1000, 2000) };
  // A narrow row breaks it before the bracket, never inside a number.
  expect(spindleSpeeds([16000], [], [], both)).toBe('2\u00a0000\u00a0rpm (file\u00a0asks\u00a016\u00a0000)');
  expect(spindleSpeeds([1500, 16000, 500], [], [], both).replaceAll('\u00a0', ' ')).toBe('1 500 rpm, then 2 000 rpm (file asks 16 000), then 1 000 rpm (file asks 500)');
  expect(spindleSpeeds([1500, 1800], [], [], both)).toBe('1 500, then 1 800 rpm');
  // The file's direction is not known here: no guess when the two ranges give different speeds.
  expect(spindleSpeeds([16000], [], [], { cw: range(1000, 2000), ccw: range(900, 3500) })).toBe('16 000 rpm');
});

it.each([
  ['T8 is not in the Library', { id: 'tools', label: 'Library' }],
  ['Tool size not known', { id: 'analyze', label: 'Choose the tool' }],
  ['Tool size not known', null],
] as const)('shows a missing cutter on the Run list with its own way forward: %s, %o', (label, way) => {
  const row = readyModel({ ...READY, unknownTool: { label, way } }).items.find(i => i.id === 'tool');
  expect(row).toMatchObject({ mark: 'needs', summary: label, actions: way ? [way] : [] });
});

it('set up without switches: Position offers Set machine zero, and Work zero is left out while nothing can be compared', () => {
  const none = { ...READY, homed: false, noSwitches: true, canSetZero: true, zero: { state: 'differs', comparable: false } } as const;
  const m = readyModel(none);
  expect(m.items.find((i) => i.id === 'position')).toEqual({ id: 'position', label: 'Position', mark: 'needs', summary: 'Machine zero not set.', actions: [{ id: 'machine-zero', label: 'Set machine zero' }] });
  expect(m.items.some((i) => i.id === 'zero')).toBe(false);
  // The tick still names the board's work zero and the position (C31, C36): only the list row changes.
  expect(m.tick).toEqual(['workZero', 'unhomed']);
  expect(readyModel({ ...none, canSetZero: false }).items.find((i) => i.id === 'position')?.actions).toEqual([]);
  // Still blocked until the board's zero is read; compared as before once machine zero is set.
  expect(readyModel({ ...none, zero: { state: 'unknown', comparable: false } }).items.find((i) => i.id === 'zero')?.summary).toBe('Not read from the board yet.');
  // After Set machine zero the board still reports not homed (no switch evidence), so the tick keeps C36.
  const hand = readyModel({ ...none, homedBy: 'hand', zero: { state: 'differs', comparable: true, distance: '3 mm from your plan.' } });
  expect(hand.items.find((i) => i.id === 'zero')?.summary).toBe('3 mm from your plan.');
  expect(hand.items.find((i) => i.id === 'position')).toMatchObject({ mark: 'done', summary: 'Set by hand.', actions: [] });
  expect(hand.tick).toEqual(['workZero', 'unhomed']);
  // A machine with switches keeps "Not homed." with Home, and "Can't compare."
  expect(readyModel({ ...none, noSwitches: false, homedBy: 'hand' }).items.find((i) => i.id === 'position')?.summary).toBe('Not homed.');
  const switches = readyModel({ ...none, noSwitches: false });
  expect(switches.items.find((i) => i.id === 'position')).toMatchObject({ summary: 'Not homed.', actions: [{ id: 'home', label: 'Home' }] });
  expect(switches.items.find((i) => i.id === 'zero')?.summary).toBe('Can’t compare.');
});

// First walk 2 (a board that is not homed): after Zero was pressed, the row still said "Can't compare" and offered
// Go to Zero, which cannot change that.
it('a work zero just set in Run, before the position is set: Work zero is left out, the tick still names it', () => {
  const unhomed = { ...READY, homed: false, zero: { state: 'differs', comparable: false } } as const;
  const set = readyModel({ ...unhomed, zero: { ...unhomed.zero, setHere: true } });
  expect(set.items.some((i) => i.id === 'zero')).toBe(false);
  expect(set.tick).toEqual(['workZero', 'unhomed']);
  expect(set.items.find((i) => i.id === 'position')).toMatchObject({ summary: 'Not homed.', actions: [{ id: 'home', label: 'Home' }] });
  // Before a zero is set here, the row leads to the Zero step.
  expect(readyModel(unhomed).items.find((i) => i.id === 'zero')).toMatchObject({ summary: 'Can’t compare.', actions: [{ id: 'place', label: 'Go to Zero' }] });
  // Once the position is set, a zero set here is compared like any other.
  const compared = readyModel({ ...READY, zero: { state: 'differs', comparable: true, setHere: true, distance: '3 mm from your plan.' } });
  expect(compared.items.find((i) => i.id === 'zero')?.summary).toBe('3 mm from your plan.');
});

it('a file with no single zero: "Can’t compare." stays, on a machine without switches too, and no zero is offered as the plan', () => {
  for (const noSwitches of [false, true]) {
    const model = readyModel({ ...READY, noSwitches, zero: { state: 'differs', comparable: false, several: true, hasPlan: false } });
    expect(model.items.find((i) => i.id === 'zero')).toMatchObject({ summary: 'Can’t compare.', actions: [{ id: 'place', label: 'Go to Zero' }] });
    expect(model.tick).toEqual(['workZero']);
    // Once its zeros were set here there is nothing left to do in Zero; the tick still asks for them (WK-4).
    const set = readyModel({ ...READY, noSwitches, zero: { state: 'differs', comparable: false, several: true, hasPlan: false, setHere: true } });
    expect(set.items.find((i) => i.id === 'zero')).toMatchObject({ summary: 'Can’t compare.', actions: [] });
    expect(set.tick).toEqual(['workZero']);
  }
});

it('a cut past travel in a file with several zeros names the system, and its button leads to Zero (WK-1)', () => {
  const check = { state: 'blocked', line: 13, message: 'Z would reach machine -1 mm.', more: 0 } as const;
  const row = (system: string | null) => readyModel({ ...READY, check: { ...check, system } }).items.find((i) => i.id === 'file');
  expect(row('G55')?.summary).toMatch(/^Line 13 \(G55\): /);
  expect(row('G55')?.actions).toEqual([{ id: 'place', label: 'Go to Zero' }]);
  expect(row(null)?.summary).toMatch(/^Line 13: /);
  expect(row(null)?.actions).toEqual([]);
});

it('puts an overhanging cut on the Run list without adding a Start condition', () => {
  const model = readyModel({ ...READY, stockWarning: 'The cut goes 2 mm past the left edge.' });
  expect(model.items.find(row => row.id === 'cut')).toMatchObject({
    label: 'Cut', mark: 'needs', summary: 'Goes 2 mm past the left edge.', actions: [{ id: 'place', label: 'Go to Zero' }],
  });
  expect(model.blocked).toBe(false);
  expect(model.tick).toEqual([]);
  const again = readyModel({ ...READY, stockWarning: 'The cut goes 2 mm past the left edge.', zeroAgain: 'The board restarted. Set X zero again.' });
  // The cut was worked out with the old zero: its row waits for the new one.
  expect(again.items.find(row => row.id === 'cut')).toBeUndefined();
  expect(again.items.find(row => row.id === 'zero')).toMatchObject({ mark: 'blocked', actions: [{ id: 'place', label: 'Go to Zero' }] });
});

it('folds ordinary spindle and feed facts, keeping overrides visible and the spindle tick required', () => {
  const spindle = { starts: true, speeds: '8000 rpm' };
  expect(marks({ ...READY, spindle }).spindle).toBe('done');
  expect(readyModel({ ...READY, spindle }).tick).toEqual(['spindle']);
  expect(marks({ ...READY, spindle, overrides: { spindle: 110, feed: 90 } })).toMatchObject({
    spindle: 'needs', feeds: 'needs',
  });
});
