/** What the page offers once the board restarted: no answer that trusts its position, and no zero that matches. */
import { RESET_AND_RECONNECT } from '@synthetos/safety';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { boardZeroCheck } from '../src/workspace/boardZeroCheck.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { jobUi } from '../src/workspace/jobUi.ts';
import { readyModel, type ReadyInput } from '../src/workspace/run/readyModel.ts';
import { positionQuestion } from '../src/workspace/unknownQuestion.ts';
import { JogSection, PositionPanel, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { PanelShell } from '../src/workspace/views/run/PanelShell.tsx';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { askedAxes, goWaits, openAxes, showZeroAgain, zeroAgain, zeroNext } from '../src/workspace/zeroAgain.ts';
import { PRESS_HERE, type ZeroAsk } from '../src/workspace/zeroCard.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const refused = { positionCount: { trusted: false, zeros: { 1: { x: 'restart', y: 'restart', z: 'restart' } }, start: null } };
const reloaded = { notices: { adviseEstop: false, previousLiveSession: true } };

it.each([['a fault', {}, true], ['a reload', reloaded, false]])('after %s the trusting answer is there only while the count is unbroken', (_name, extra, setPosition) => {
  expect(positionQuestion(snap(extra), {}).verify).not.toBeNull();
  // After a reload Set position… is in the Position card, as before.
  expect(positionQuestion(snap({ ...extra, ...refused }), {})).toMatchObject({ verify: null, setPosition });
});

it.each([[{}], [reloaded]])('in an alarm only a reset is left, and the question says so', (extra) => {
  const alarm = snap({ ...extra, ...refused, live: { ...snap().live, machineClass: 'alarm' } });
  expect(positionQuestion(alarm, {})).toMatchObject({ verify: null, setPosition: false, body: RESET_AND_RECONNECT });
});

const bytes = new TextEncoder().encode('G21 G90 G17\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F200\nG1 X40 F900\nG0 Z5\nM30\n');
const result = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
type Axis = 'x' | 'y' | 'z' | 'a';
const XYZ = ['x', 'y', 'z'] as const;
const WORDS = 'The board restarted. Set X, Y and Z zero again.';

/** The open file, with these axes of G54 open, and what the session says about it. */
function opened(axes: readonly Axis[], { text: words = WORDS, systems = [1], ...extra }: { text?: string; systems?: number[] } & Record<string, unknown> = {}) {
  const open = Object.fromEntries(axes.map((axis) => [axis, 'restart']));
  const start = axes.length === 0 ? null : { text: words, systems, axes };
  return snap({ missingSwitchAxes: [], job: { ...job(), hash: result.hash }, positionCount: { trusted: true, zeros: Object.fromEntries(systems.map((n) => [n, open])), start }, ...extra });
}
const block = (axes: readonly Axis[], words = WORDS) => ({ text: words, systems: [1], axes });

beforeEach(() => { currentFile.value = { name: 'part.nc', bytes, preview: result }; });
afterEach(() => { currentFile.value = null; jobStep.value = 'file'; });

it("the board's work zero matches no plan until it is set again, for any one axis of the file's own system", () => {
  const zero = { x: 10, y: 20, z: -5 };
  expect(boardZeroCheck(snap(), zero).zero.state).toBe('match');
  const after = boardZeroCheck(opened(['z']), zero);
  expect(after.zero.state).toBe('differs');
  expect(after.established).toBe(false);
  expect(boardZeroCheck(opened(['z'], { systems: [2] }), zero).zero.state).toBe('match');
  expect(boardZeroCheck(null, zero).established).toBe(false);
});

it('an open zero counts in the systems the file cuts in, and in any while the board’s own is not read', () => {
  const s = opened(['x'], { systems: [2] });
  expect(openAxes(s)).toEqual([]);
  expect(openAxes(s, { systems: [], known: true })).toEqual([]);
  expect(openAxes(s, { systems: ['G54', 'G55'], known: true })).toEqual(['x']);
  expect(openAxes({ ...s, values: {} })).toEqual(['x']);
  expect(goWaits(undefined, ['x'])).toBeNull();
});

it('the reason is for the open file, and for a start that is still to come', () => {
  const ui = jobUi(view(opened(XYZ)));
  expect(zeroAgain(ui, result)?.text).toBe(WORDS);
  expect(zeroAgain(ui, { hash: 'another file' })).toBeNull();
  expect(zeroAgain(ui, null)).toBeNull();
  expect(zeroAgain({ ...ui, active: true }, result)).toBeNull();
  expect(zeroAgain({ ...ui, job: null }, result)).toBeNull();
  expect(zeroAgain(jobUi(null), result)).toBeNull();
});

describe('the Run list', () => {
  const READY: ReadyInput = {
    connected: true, jobsOn: true, block: null, wait: null, fileName: 'part.nc', check: { state: 'done', lines: 7, toolChanges: 0, seconds: 60 },
    zero: { state: 'differs', comparable: true }, homed: false, homedBy: undefined, canHome: false, travel: { kind: 'unchecked', why: 'x', text: 'x' },
    modes: null, feeds: 'Feeds: within range', spindle: { starts: true, speeds: '16 000 rpm' },
  };

  it('has the reason first, with Go to Zero; no tick, no travel, no comparison, and Start is off', () => {
    const m = readyModel({ ...READY, zeroAgain: WORDS });
    expect(m.items[0]).toEqual({ id: 'zero', label: 'Work zero', mark: 'blocked', summary: WORDS, actions: [{ id: 'place', label: 'Go to Zero' }] });
    expect(m.items.map((i) => i.id)).toEqual(['zero', 'file', 'feeds', 'position', 'spindle']);
    expect(m).toMatchObject({ tick: [], blocked: true });
    const after = readyModel({ ...READY, zeroAgain: null });
    expect(after.tick).toContain('workZero');
    expect(after.blocked).toBe(false);
  });

  it('says nothing of a cut past the edge until the zero is set again: that was worked out with the old one', () => {
    const cut = (zeroAgain: string | null) => readyModel({ ...READY, stockWarning: 'The cut goes 2 mm past the left edge.', zeroAgain }).items.find((i) => i.id === 'cut');
    expect(cut(WORDS)).toBeUndefined();
    expect(cut(null)).toMatchObject({ mark: 'needs', summary: 'Goes 2 mm past the left edge.', actions: [] });
  });

  it('leaves out a Z zero that is too high: that was the old one', () => {
    const check = { state: 'blocked', line: 2, message: 'Z', more: 0, lowerZero: true } as const;
    expect(readyModel({ ...READY, check, zeroAgain: WORDS }).items.map((i) => i.id)).not.toContain('file');
    expect(readyModel({ ...READY, check: { ...check, lowerZero: false }, zeroAgain: WORDS }).items.map((i) => i.id)).toContain('file');
  });
});

describe('the Zero step', () => {
  const card = (again: ReturnType<typeof block> | null, tooHigh = false, press: ZeroAsk['press'] = 'here'): El => {
    let el: El | undefined;
    const ask = { ...PRESS_HERE, press };
    renderToString(h(() => { el = root(h(PlacePanel, { job: SEED_JOB, edit: () => {}, advanced: false, travel: null, tooHigh, again, ask })); return null; }, null));
    return el!;
  };

  it.each([[XYZ, 'XYZ row'], [['z'], 'Z row'], [['x', 'y'], 'X and Y rows']] as const)('says why, and which Zero to press, for %j', (axes, rows) => {
    const el = card(block(axes), true);
    expect(text(one(el, byAttr('data-place', 'zero-again')))).toBe(WORDS);
    expect(text(one(el, byAttr('class', 'zero-act')))).toContain(`then press  on the ${rows} in Position.`);
    expect(all(el, byAttr('data-place', 'machine-zero'))).toEqual([]);
  });

  it('the place of the tool is for X, Y and Z: for A alone the reason is all', () => {
    expect(text(one(card(block([...XYZ, 'a'])), byAttr('class', 'zero-act')))).toContain('then press  on the XYZ row in Position.');
    expect(text(one(card(block(['z', 'a'])), byAttr('class', 'zero-act')))).toContain('then press  on the Z row in Position.');
    const last = card(block(['a'], 'The board restarted. Set A zero again.'));
    expect(text(one(last, byAttr('data-place', 'zero-again')))).toBe('The board restarted. Set A zero again.');
    expect(all(last, byAttr('class', 'zero-act'))).toEqual([]);
  });

  it.each([[XYZ], [['a']]] as const)('while the zero buttons wait for the position, %j: the card names Check… first', (axes) => {
    const el = card(block(axes), false, 'check');
    expect(text(one(el, byAttr('class', 'zero-act')))).toBe('Press Check… in Position first.');
    expect(all(card(block(axes), false, 'elsewhere'), byAttr('class', 'zero-act'))).toEqual([]);
  });

  it('is as before without an open zero', () => {
    expect(all(card(null), byAttr('data-place', 'zero-again'))).toEqual([]);
  });

  it('the step bar says to set it again', () => {
    const step = (axes: readonly Axis[]) => stepValues({ state: { status: 'ready', fileName: 'part.nc', result } } as never, liveModel(opened(axes)).model, 'zero').steps[2];
    expect(step(['z'])).toMatchObject({ value: 'Set it again', state: 'blocked' });
    expect(step([])).toMatchObject({ state: 'current' });
  });

  it('Next works and is not blue while a zero is open', () => {
    jobStep.value = 'zero';
    const next = (zeroOpen: boolean) => /<button[^>]*job-step-next[^>]*>/.exec(renderToString(h(PanelShell, { active: false, zeroOpen })))?.[0];
    expect(next(true)).toContain('class="small"');
    expect(next(true)).not.toContain('disabled=');
    expect(next(false)).toContain('class="small primary"');
  });

  it('Go to Zero brings the reason into view', () => {
    const scrollIntoView = vi.fn();
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => run());
    const querySelector = vi.fn((): unknown => ({ scrollIntoView }));
    showZeroAgain({ querySelector } as unknown as Document);
    expect(querySelector).toHaveBeenCalledWith('[data-place="zero-again"]');
    expect(scrollIntoView).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('the buttons', () => {
  const html = (s: ReturnType<typeof snap>, panel: typeof PositionPanel = PositionPanel) => {
    const { model } = liveModel(s);
    const { message } = view(s);
    const axes = XYZ.map((axis) => ({ axis, work: 1, machine: 1, homed: null }));
    model.live.value = { ...view(s), message: { ...message, dro: { axes, units: 'mm', wcs: null, marker: null, machineSource: { label: 'status report', at: 0, ageMs: 0, lag: 'none' } }, lag: { amberMs: 1000, redMs: 2000 } } } as unknown as ReturnType<typeof view>;
    model.actions.value = { motion: async () => null, job: async () => null } as never;
    return renderToString(h(panel, { model, onGoToZero: () => undefined } as never));
  };
  const button = (page: string, label: string) => (page.match(/<button[^>]*>/g) ?? []).find((b) => b.includes(`aria-label="${label}"`)) ?? '';
  const at = { live: { ...snap().live, xyzAt: 0, mpoAt: 0 } };
  const blue = (page: string) => ['X', 'Y', 'Z', 'X, Y and Z'].filter((axis) => / primary"/.test(button(page, `Set ${axis} work zero here`)));

  it('Go to zero is off for an open axis, and for XYZ while one is open', () => {
    const page = html(opened(['x'], at));
    expect(button(page, 'Go to X zero')).toContain('data-tip="Go to X zero. Set X zero again first."');
    expect(button(page, 'Go to X, Y and Z zero')).toMatch(/Set X zero again first\..*disabled/);
    expect(button(page, 'Go to Y zero')).not.toContain('again first');
    expect(button(page, 'Set X work zero here')).not.toContain('disabled');
  });

  it('so are the same buttons in Offsets and on the jog pad', () => {
    expect(button(html(opened(['x'], at), ZeroSection as never), 'Go to X zero')).toMatch(/Set X zero again first\..*disabled/);
    expect(button(html(opened(['x'], at), ZeroSection as never), 'Go to Y zero')).not.toContain('again first');
    expect(button(html(opened(['y'], at), JogSection as never), 'Go to X0 Y0')).toMatch(/Set Y zero again first\..*disabled/);
    expect(button(html(opened(['z'], at), JogSection as never), 'Go to X0 Y0')).not.toContain('disabled');
  });

  it('in the Zero step the Zero to press is blue: XYZ for all three, else each open axis', () => {
    expect(blue(html(opened(XYZ, at)))).toEqual([]);
    jobStep.value = 'zero';
    expect(blue(html(opened(XYZ, at)))).toEqual(['X, Y and Z']);
    expect(blue(html(opened(['x', 'z'], at)))).toEqual(['X', 'Z']);
    expect(blue(html(opened([], at)))).toEqual([]);
  });

  it('A has a row while the open file waits for its zero, and is blue after X, Y and Z', () => {
    jobStep.value = 'zero';
    const set = 'Set A work zero here';
    expect(button(html(opened(XYZ, at)), set)).toBe('');
    const all = html(opened([...XYZ, 'a'], at));
    expect(blue(all)).toEqual(['X, Y and Z']);
    expect(button(all, set)).not.toContain('primary');
    expect(blue(html(opened(['x', 'y', 'a'], at)))).toEqual(['X', 'Y']);
    const last = html(opened(['a'], at));
    expect(button(last, set)).toContain('primary');
    expect(button(last, 'Go to A zero')).toMatch(/Set A zero again first\..*disabled/);
    expect(button(last, 'Go to X, Y and Z zero')).not.toContain('again first');
    expect(button(html(opened([], at)), set)).toBe('');
    expect(openAxes(opened(['a']))).toEqual([]);
  });

  it('the row of A stays in the Zero step once it is set, and goes with the step', () => {
    expect(askedAxes([], block([...XYZ, 'a']))).toEqual(['a']);
    expect(askedAxes(['a'], null)).toEqual([]);
    expect(askedAxes(['a'], block(XYZ))).toEqual([]);
    jobStep.value = 'zero';
    expect(askedAxes([], null)).toEqual([]);
    expect(askedAxes([], block(['a']))).toEqual(['a']);
    expect(askedAxes(['a'], block(['a']))).toEqual(['a']);
    expect(askedAxes(['a'], block(XYZ))).toEqual(['a']);
    expect(askedAxes(['a'], null)).toEqual(['a']);
  });

  it('none is blue while the board is in another system: a zero would go there', () => {
    jobStep.value = 'zero';
    expect(blue(html(opened(XYZ, { ...at, systems: [2] })))).toEqual([]);
    expect(zeroNext(null, block(XYZ), XYZ)).toBe(false);
  });
});
