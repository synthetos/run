/** Home, jog, Set zero, Go to zero and Start are off while a press would wait (SAFETY §4.5b): a title, and nothing moves. */
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { MotionCommand } from '../src/machine-worker/rpc.ts';
import { HomeQuick, HomeSection } from '../src/workspace/homing.ts';
import { createWorkspaceModel, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { jogWait, pressWait } from '../src/workspace/pressWait.ts';
import { JogSection, PositionPanel, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { snap, view } from './runMotionHarness.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const SETTINGS = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2 };
const WAITS = [
  ['Setting up the connection…', { connectionReads: true }],
  ['Checking the file…', { job: { phase: 'loading' } }],
] as const;

function machine(extra: Record<string, unknown> = {}, settings: Record<string, number> = SETTINGS) {
  const model = createWorkspaceModel();
  model.live.value = { ...view(snap(extra), true, [{ axis: 'x', machine: 0, work: 0 }]), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
  model.actions.value = { motion: vi.fn(async () => null) } as unknown as LiveActions;
  return model;
}
type Model = ReturnType<typeof machine>;

const panels: [string, (m: Model) => ComponentChild, RegExp][] = [
  ['jog', (m) => h(JogSection, { model: m, onGoToZero: () => undefined }), /aria-label="(?:X[+−]|Y[+−]|X[+−], Y[+−]|Z up|Z down|Go to X0 Y0)"/],
  ['Position', (m) => h(PositionPanel, { model: m }), /data-machine-control="zero"/],
  ['Offsets', (m) => h(ZeroSection, { model: m }), /aria-label="(?:Set work zero for|Go to)/],
  ['quick Home', (m) => h(HomeQuick, { model: m }), /aria-label="Home all/],
  ['Home', (m) => h(HomeSection, { model: m }), /aria-label="Home (?:all|X)/],
];
const buttons = (html: string, which: RegExp) => (html.match(/<button[^>]*>/g) ?? []).filter((b) => which.test(b));
/** The reason as a button's title, or in an icon button's own tip. */
const tip = (reason: string) => new RegExp(`(?:title|data-tip)="[^"]*${reason}"`);
/** What is laid out: tags, classes and words. Home is blue only while it can be pressed; `primary` is only its colour. */
const layout = (html: string) => html.replaceAll(' primary"', '"').replace(/<(\/?\w+)([^>]*)>/g, (_, tag: string, rest: string) => `<${tag}${/ class="[^"]*"/.exec(rest)?.[0] ?? ''}>`);

it.each(panels)('%s is off with the reason as a title only, and nothing appears or goes', (_, panel, which) => {
  const usual = renderToString(h('div', null, panel(machine())));
  expect(buttons(usual, which).length).toBeGreaterThan(0);
  for (const b of buttons(usual, which)) expect(b).not.toContain('disabled');
  for (const [title, extra] of WAITS) {
    const html = renderToString(h('div', null, panel(machine(extra))));
    for (const b of buttons(html, which)) expect(b).toContain('disabled');
    expect(html).toMatch(tip(title));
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
  model.live.value = view(snap({ connectionReads: true }));
  await down();
  expect(sent).toEqual([]);
  await act(() => { window.dispatchEvent(Object.assign(new Event('pointerup'), contact)); });

  await show({});
  await down();
  expect(sent).toMatchObject([{ op: 'jog', distanceMm: null }]);
  for (const extra of [{ connectionReads: true }, { job: { phase: 'loading' } }, { live: { ...snap().live, xyzAt: undefined, awaitingAxes: 'read' } }]) {
    await show({ base: 'JOGGING', motion: { op: 'jog', hold: true }, ...extra });
    expect(plus()['disabled']).toBeUndefined();
    expect(plus()['onPointerUp']).toBeTypeOf('function');
  }
  await act(() => { (plus()['onPointerUp'] as () => void)(); });
  expect(sent.at(-1)).toEqual({ op: 'jogRelease' });
  expect(all(tree!, byAttr('data-jog', 'note'))).toEqual([]);
});
