/** Home, jog, Set zero, Go to zero and Start are off while a press would wait (SAFETY §4.5b): a title, and nothing moves. */
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { MotionCommand } from '../src/machine-worker/rpc.ts';
import { HomeQuick, HomeSection } from '../src/workspace/homing.ts';
import { createWorkspaceModel, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { jogWait, pressWait } from '../src/workspace/pressWait.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { ProbeZ } from '../src/workspace/probe/ProbeZ.ts';
import { UnknownModal } from '../src/workspace/unknownModal.ts';
import { JogSection, PositionPanel, SpindleSection, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { PLAN } from './probeCardFixtures.ts';
import { probeSnap } from './probeFixture.ts';
import { snap, view } from './runMotionHarness.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const SETTINGS = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2 };
const WAITS = [
  ['Setting up the connection…', { connectionReads: 'setup' }],
  ['Wait a moment.', { connectionReads: 'read' }],
  ['No status from the machine. Wait for it to answer.', { connectionReads: 'silent' }],
  ['Checking the file…', { job: { phase: 'loading' } }],
] as const;

function machine(extra: Record<string, unknown> = {}, settings: Record<string, number> = SETTINGS) {
  const model = createWorkspaceModel();
  const usual = { values: { g92: { value: { x: 1 }, status: 0, at: 0 } } };
  model.live.value = { ...view(snap({ ...usual, ...extra }), true, [{ axis: 'x', machine: 0, work: 0 }]), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
  model.actions.value = { motion: vi.fn(async () => null) } as unknown as LiveActions;
  return model;
}
type Model = ReturnType<typeof machine>;

const panels: [string, (m: Model) => ComponentChild, RegExp][] = [
  ['jog', (m) => h(JogSection, { model: m, onGoToZero: () => undefined }), /aria-label="(?:X[+−]|Y[+−]|X[+−], Y[+−]|Z up|Z down|Go to X0 Y0)"/],
  ['Position', (m) => h(PositionPanel, { model: m }), /data-machine-control="zero"/],
  ['Offsets', (m) => h(ZeroSection, { model: m }), /aria-label="(?:Set work zero for|Go to)|data-machine-control="offset"/],
  ['quick Home', (m) => h(HomeQuick, { model: m }), /aria-label="(?:Home all|Set machine zero)/],
  ['Home', (m) => h(HomeSection, { model: m }), /aria-label="(?:Home (?:all|X)|Set machine zero)/],
  ['probe', (m) => h(ProbeZ, { model: probing(m) }), /data-action="probe-start"/],
];
/** The same machine with the touch test passed. */
function probing(m: Model): Model {
  const { message, ...rest } = m.live.value;
  const probeZ = probeSnap({ step: 'ready', plan: PLAN });
  m.live.value = { ...rest, message: { ...message, snapshot: { ...message!.snapshot, probeZ } } } as LiveView;
  return m;
}
const buttons = (html: string, which: RegExp) => (html.match(/<button[^>]*>/g) ?? []).filter((b) => which.test(b));
/** The reason as a button's title, or in an icon button's own tip. */
const tip = (reason: string) => new RegExp(`(?:title|data-tip)="[^"]*${reason}"`);
/** What is laid out: tags, classes and words. Home is blue only while it can be pressed; `primary` is only its colour. */
const layout = (html: string) => html.replaceAll(' primary"', '"').replace(/<(\/?\w+)([^>]*)>/g, (_, tag: string, rest: string) => `<${tag}${/ class="[^"]*"/.exec(rest)?.[0] ?? ''}>`);

/** The line jog has always had for this reason: this wait does not end by itself. */
const SILENT_LINE = '<p class="motion-note" data-jog="note" role="status">No status from the machine. Wait for it to answer.</p>';

it.each(panels)('%s is off with the reason as a title only, and nothing appears or goes while it ends by itself', (name, panel, which) => {
  const usual = renderToString(h('div', null, panel(machine())));
  expect(buttons(usual, which).length).toBeGreaterThan(0);
  for (const b of buttons(usual, which)) expect(b).not.toContain('disabled');
  for (const [title, extra] of WAITS) {
    const html = renderToString(h('div', null, panel(machine(extra))));
    for (const b of buttons(html, which)) expect(b).toContain('disabled');
    expect(html).toMatch(tip(title));
    const silentJog = name === 'jog' && 'connectionReads' in extra && extra.connectionReads === 'silent';
    expect(html.includes(SILENT_LINE)).toBe(silentJog);
    expect(layout(html.replace(SILENT_LINE, ''))).toBe(layout(usual));
  }
});

it('Spindle on and coolant on are off with the reason while the connection reads; off never waits, nor the file check', () => {
  const card = (extra: Record<string, unknown>) => renderToString(h(SpindleSection, { model: machine(extra) }));
  const which = /data-machine-control="(?:spindle|coolant)"/;
  const usual = card({});
  expect(buttons(usual, which)).toHaveLength(4);
  for (const [title, extra] of WAITS) {
    const [off, ...on] = buttons(card(extra), which);
    expect(off).toContain('data-output-off');
    expect(off).not.toContain('disabled');
    expect(on).toHaveLength(3);
    for (const b of on) {
      expect(b.includes('disabled')).toBe('connectionReads' in extra);
      expect(tip(title).test(b)).toBe('connectionReads' in extra);
    }
    expect(layout(card(extra))).toBe(layout(usual));
    // The speed can still be typed.
    expect(/<input[^>]*spindle"[^>]*>/.exec(card(extra))?.[0]).not.toContain('disabled');
  }
  const running = { live: { ...snap().live, cof: 1 }, connectionReads: 'read' };
  const coolant = buttons(card(running), /data-machine-control="coolant"/)[0];
  expect(coolant).toContain('aria-pressed="true"');
  expect(coolant).not.toContain('disabled');
});

it('the coordinate system in the Position panel is off with the reason', () => {
  uiLevel.set('advanced');
  onTestFinished(() => uiLevel.set('simple'));
  const picker = (extra: Record<string, unknown>) => {
    const model = machine(extra);
    const { message, ...rest } = model.live.value;
    model.live.value = { ...rest, message: { ...message, dro: { ...message!.dro, wcs: { code: 'G54', offsets: null, total: null } } } } as LiveView;
    return buttons(renderToString(h(PositionPanel, { model })), /aria-label="Work coordinate system"/)[0];
  };
  expect(picker({})).not.toContain('aria-disabled');
  for (const [title, extra] of WAITS) {
    expect(picker(extra)).toContain('aria-disabled');
    expect(picker(extra)).toContain(`title="${title}"`);
  }
});

it('"Has the machine moved?" offers to set the position only while that press works; the other answers stay', () => {
  const unknown = { base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], primaryOverlay: 'UNKNOWN' };
  const question = (extra: Record<string, unknown>) => renderToString(h(UnknownModal, { model: machine({ ...unknown, ...extra }) }));
  const usual = question({});
  expect(buttons(usual, /unknown-position/)[0]).not.toContain('disabled');
  for (const [title, extra] of WAITS) {
    const html = question(extra);
    expect(buttons(html, /unknown-position/)[0]).toMatch(/disabled/);
    expect(buttons(html, /unknown-position/)[0]).toMatch(tip(title));
    for (const b of buttons(html, /unknown-(?:verify|later)/)) expect(b).not.toContain('disabled');
    expect(layout(html)).toBe(layout(usual));
  }
});

it('a hold waits for the position after a move, like a step, without a line for the moment it takes', () => {
  const live = { ...snap().live, xyzAt: undefined };
  const stale = 'No status from the machine. Wait for it to answer.';
  expect(jogWait(view(snap({ live: { ...live, awaitingAxes: 'requested' } })))).toEqual({ why: stale, line: null });
  expect(jogWait(view(snap({ live: { ...live, awaitingAxes: 'retry' } })))).toEqual({ why: stale, line: stale });
  expect(jogWait(view(snap({ live })))).toEqual({ why: stale, line: stale });
  expect(jogWait(view(snap()))).toEqual({ why: null, line: null });
  expect(jogWait(null)).toEqual({ why: null, line: null });
  expect(pressWait(null)).toBeNull();
});

it('says nothing about homing switches that were not read yet', () => {
  for (const Home of [HomeQuick, HomeSection]) {
    const html = renderToString(h(Home, { model: machine({}, {}) }));
    expect(html).not.toContain('No axis has a homing switch');
    expect(html).toMatch(tip('Settings not read yet'));
    expect(renderToString(h(Home, { model: machine({}, { xam: 1, xsn: 0, xsx: 0, xsv: 0 }) }))).toContain('No axis has a homing switch');
  }
});

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
});
afterEach(() => { vi.unstubAllGlobals(); });

it('never turns off the button that is being held, and takes no press while it waits', async () => {
  const model = machine();
  const sent: MotionCommand[] = [];
  model.actions.value = { motion: async (c: MotionCommand) => { sent.push(c); return null; } } as unknown as LiveActions;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() { tree = root(h(JogSection, { model })); return null; }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  const show = async (extra: Record<string, unknown>) => { model.live.value = view(snap(extra)); await draw(); };
  const plus = () => one(tree, byAttr('aria-label', 'X+')).props;
  const contact = { pointerId: 1, isPrimary: true, button: 0, buttons: 1, ctrlKey: false };
  const down = () => act(async () => {
    window.dispatchEvent(Object.assign(new Event('pointerdown'), contact));
    (plus()['onPointerDown'] as (e: unknown) => void)({ ...contact, currentTarget: {} });
    await Promise.resolve();
  });
  await draw();
  await act(() => { (one(tree, (n) => n.tag === 'button' && text(n) === 'Hold').props['onClick'] as () => void)(); });
  await draw();

  // The press was drawn as live, but the reads began before it landed.
  model.live.value = view(snap({ connectionReads: 'setup' }));
  await down();
  expect(sent).toEqual([]);
  await act(() => { window.dispatchEvent(Object.assign(new Event('pointerup'), contact)); });

  // The same while the open file is checked, after a zero or a homing. Still held when the check ends, it stays still, and no message comes.
  await show({});
  model.live.value = view(snap({ job: { phase: 'loading' } } as never));
  await down();
  await draw();
  expect(plus()['disabled']).toBe(true);
  await show({});
  await show({});
  expect(sent).toEqual([]);
  expect(all(tree!, byAttr('data-jog', 'note'))).toEqual([]);
  await act(() => { window.dispatchEvent(Object.assign(new Event('pointerup'), contact)); });

  await show({});
  await down();
  expect(sent).toMatchObject([{ op: 'jog', distanceMm: null }]);
  for (const extra of [{ connectionReads: 'setup' }, { job: { phase: 'loading' } }, { live: { ...snap().live, xyzAt: undefined, awaitingAxes: 'read' } }]) {
    await show({ base: 'JOGGING', motion: { op: 'jog', hold: true }, ...extra });
    expect(plus()['disabled']).toBeUndefined();
    expect(plus()['onPointerUp']).toBeTypeOf('function');
  }
  await act(() => { (plus()['onPointerUp'] as () => void)(); });
  expect(sent.at(-1)).toEqual({ op: 'jogRelease' });
  expect(all(tree!, byAttr('data-jog', 'note'))).toEqual([]);
});
