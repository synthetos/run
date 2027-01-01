/** A press that was not sent says so in the tab that is open; while it waits, its buttons and the numbers stay true. */
import { h, type ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it } from 'vitest';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { createWorkspaceModel, type LiveActions, type LiveView, type WorkspaceModel } from '../src/workspace/model.ts';
import { homingView, motionUi } from '../src/workspace/motion.ts';
import { HomeSection } from '../src/workspace/homing.ts';
import { JogSection, PositionPanel, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { RunInspector, type InspTab } from '../src/workspace/views/run/inspector.tsx';
import { jogLine } from '../src/workspace/views/run/unsentNote.ts';
import { stripStatus } from '../src/workspace/status.ts';
import type { StopHooks } from '../src/workspace/views/JobViews.ts';
import { snap, view } from './runMotionHarness.ts';

const TEXT = 'Not sent: the board did not answer in time.';
const unsent = { kind: 'refused', text: TEXT, at: 5, unsent: true };

function model(v: LiveView): WorkspaceModel {
  const m = createWorkspaceModel();
  m.live.value = v;
  m.actions.value = { motion: () => Promise.resolve(null) } as unknown as LiveActions;
  return m;
}
const notes = (node: ComponentChild): string[] =>
  [...renderToString(node as never).matchAll(/<p class="motion-note"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1] as string);
const withNotice = (notices: object, extra: object = {}) => model(view(snap({ notices: { adviseEstop: false, ...notices }, ...extra })));
const inspector = (m: WorkspaceModel, tab: InspTab) => h(RunInspector, { model: m, stops: {} as StopHooks, tab, setTab: () => undefined });

const level = uiLevel.value.value;
afterEach(() => { uiLevel.set(level); });

it('a zero that was not sent is said once in each of Jog, Offsets and Home', () => {
  const m = withNotice({ change: unsent });
  expect(notes(h(JogSection, { model: m, inTab: true }))).toEqual([TEXT]);
  expect(notes(h(ZeroSection, { model: m }))).toEqual([TEXT]);
  expect(notes(h(HomeSection, { model: m }))).toEqual([TEXT]);
});

it('a move that was not sent is in the status strip, so no tab repeats it', () => {
  const m = withNotice({ motion: { kind: 'refused', text: TEXT, at: 5 } }, { job: null });
  expect(stripStatus(m.live.value, null).text).toContain(TEXT);
  uiLevel.set('advanced');
  expect(renderToString(inspector(m, 'jog'))).not.toContain(TEXT);
  uiLevel.set('simple');
  expect(renderToString(inspector(m, 'jog'))).not.toContain(TEXT);
});

it('the Jog tab says it before the wait for the position, which it caused', () => {
  const m = withNotice({ change: unsent }, { live: { awaitingAxes: 'retry', pos: {}, mpo: {} } });
  expect(notes(h(JogSection, { model: m, inTab: true }))).toEqual([TEXT]);
});

it('the Jog tab’s own newer answer comes first', () => {
  expect(jogLine({ unsent: TEXT, wait: 'wait', said: null })).toBe(TEXT);
  expect(jogLine({ unsent: TEXT, wait: null, said: 'said' })).toBe('said');
  expect(jogLine({ unsent: null, wait: 'wait', said: 'said' })).toBe('wait');
});

it('no other result comes to the Jog tab: those are the status strip’s (owner, 2026-11-09)', () => {
  const { unsent: _mark, ...other } = unsent;
  expect(notes(h(JogSection, { model: withNotice({ change: other, motion: { ...other, kind: 'paused', text: 'Paused' } }), inTab: true }))).toEqual([]);
});

it.each(['spindle', 'live'] as const)('Advanced: the %s tab says it under its own content', (tab) => {
  uiLevel.set('advanced');
  const html = renderToString(inspector(withNotice({ change: unsent }, { job: null }), tab));
  const pane = html.slice(html.indexOf(`id="insp-pane-${tab}"`));
  const next = pane.indexOf('role="tabpanel"', 60);
  expect(pane.slice(0, next < 0 ? undefined : next)).toContain(TEXT);
});

it('Simple: it is the last line, below every button', () => {
  uiLevel.set('simple');
  const html = renderToString(inspector(withNotice({ change: unsent }, { job: null }), 'jog'));
  expect(html.split(TEXT)).toHaveLength(2);
  expect(html.indexOf(TEXT)).toBeGreaterThan(html.lastIndexOf('<button'));
});

it.each([
  ['a zero or offset moves nothing', { op: 'change', phase: 'drain' }, 'IDLE_UNHOMED'],
  ['Go to zero is not sent yet', { op: 'goToZero', phase: 'feed', waiting: true }, 'JOGGING'],
  ['Home is not sent yet', { op: 'home', phase: 'feed', waiting: true }, 'HOMING'],
])('%s: the buttons say to wait, not that a move is running', (_, motion, base) => {
  const v = view(snap({ base, motion: { hold: false, held: false, stopping: false, ...motion } }));
  expect(motionUi(v).reason).toBe('Wait a moment.');
  expect(homingView(v, {}).reason).toBe('Wait a moment.');
});

it('a move that is on its way still says so', () => {
  const v = view(snap({ base: 'JOGGING', motion: { op: 'goToZero', phase: 'drain', hold: false, held: false, stopping: false } }));
  expect(motionUi(v).reason).toBe('A move is running.');
});

it('the Position card keeps the last numbers, muted, while the position is not known', () => {
  const v = view(snap(), true, [{ axis: 'x', machine: null, work: null, last: { machine: -12.5, work: 3.25 } } as never, { axis: 'y', machine: 1, work: 2 }]);
  const html = renderToString(h(PositionPanel, { model: model(v) }));
  const row = (axis: string) => html.slice(html.indexOf(`data-position-axis="${axis}"`)).slice(0, 400);
  expect(row('x')).toMatch(/<strong[^>]*class="muted"[^>]*>3\.250</);
  expect(row('y')).toMatch(/<strong(?![^>]*muted)[^>]*>2\.000</);
});
